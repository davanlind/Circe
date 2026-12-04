import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import type { CastChatFailure, CastExecuteResult } from '@openfamily/shared';
import { query, withTransaction } from '../db';
import { authMiddleware, AuthRequest, isParentAccount } from '../middleware/auth';
import { broadcast } from '../lib/broadcaster';
import logger from '../lib/logger';
import { authorOf } from '../lib/spells';
import { castChat, TURN_TIMEOUT_MS } from '../services/castSpell/chat';
import { CastConflictError, executeCast, parseExecuteRequest } from '../services/castSpell/execute';
import { spellFailure } from '../services/castSpell/failure';
import { ChatRequestSchema, issuesOf, type ValidationIssue } from '../services/castSpell/schemas';
import { executeSmartHome } from '../services/castSpell/smartHomeExecute';
import { COMMAND_STATUS, CommandRefused } from '../services/smartHome/command';
import { HomeAssistantError } from '../services/smartHome/haSocket';
import { getFamilyCategories } from './categories';

// Cast a Spell, Circe's voice and text command centre.
//
//   POST /api/circe/spells/chat      CastChatRequest → CastChatResponse. Gemini
//        answers, looking up the household with read-only tools. Changes
//        nothing: what it offers to change comes back as proposals. When it
//        fails, a CastChatFailure: a code, a safe technical line and a short
//        reference that is also in the server's log.
//   POST /api/circe/spells/execute   CastExecuteRequest → CastExecuteResult.
//        Saves the card a person confirmed, in one transaction, and tells the
//        other screens. 409 cast_conflict when the household changed since.
//        A card about devices is sent to Home Assistant instead, after the same
//        checks as POST /api/smart-home/command, with the same error codes.
//
// Every member may use both, with the rights they have on the pages: budgets
// are out of reach, and a child's chore worth points waits for a parent. API
// tokens cannot see or use the devices here, as on /api/smart-home.

const router = Router();
router.use(authMiddleware);

// Each message can be several requests to Gemini. Looser than the other
// outbound routes, since a conversation is many short messages.
const chatLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'AI_RATE_LIMITED' },
});

const invalid = (res: Response, issues: ValidationIssue[]) => res.status(400).json({
    success: false,
    error: 'invalid_request',
    message: issues.map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message)).join('; '),
    issues,
});

/**
 * A backstop above the turn's own 90 s (TURN_TIMEOUT_MS): whatever happens,
 * the drawer gets an answer before its own 100 s wait and nginx's 300 s.
 * Node itself never ends a response that takes long (server.timeout is 0).
 */
export const CHAT_RESPONSE_GUARD_MS = TURN_TIMEOUT_MS + 5_000;

router.post('/chat', chatLimiter, async (req: AuthRequest, res) => {
    const startedAt = Date.now();
    const guard = setTimeout(() => {
        if (res.headersSent) return;
        const reference = randomUUID().slice(0, 8);
        logger.warn('cast_spell.chat_failed', { reference, code: 'AI_TIMEOUT', step: 'response_guard', durationMs: Date.now() - startedAt });
        const body: CastChatFailure = { success: false, error: 'AI_TIMEOUT', detail: `No answer within ${Math.round(CHAT_RESPONSE_GUARD_MS / 1000)} s`, reference };
        res.status(504).json(body);
    }, CHAT_RESPONSE_GUARD_MS);
    guard.unref();
    res.on('close', () => clearTimeout(guard));
    try {
        const parsed = ChatRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));

        const answer = await castChat(req.userId!, parsed.data, { smartHome: req.authKind !== 'api' });
        if (res.headersSent) return undefined;
        // Never the words themselves: a conversation stays between the family and Gemini.
        logger.info('cast_spell.answered', {
            model: answer.model,
            fallbackUsed: answer.fallbackUsed,
            tools: answer.toolsUsed,
            proposals: answer.proposals.map((proposal) => proposal.kind),
            durationMs: Date.now() - startedAt,
        });
        return res.json({ success: true, data: answer });
    } catch (error) {
        clearTimeout(guard);
        const failure = spellFailure(error);
        const reference = randomUUID().slice(0, 8);
        // Everything Google said, under the reference the person sees.
        logger[failure.status >= 500 && failure.code === 'SPELL_INTERNAL' ? 'error' : 'warn']('cast_spell.chat_failed', {
            reference,
            ...failure.log,
            durationMs: Date.now() - startedAt,
        });
        if (res.headersSent) return undefined;
        const body: CastChatFailure = {
            success: false,
            error: failure.code,
            detail: failure.detail,
            reference,
            ...(failure.limit ?? {}),
        };
        return res.status(failure.status).json(body);
    }
});

// A card is saved once. A phone that lost its connection and tries again, or a
// double tap, gets the first answer back instead of a second carton of milk.
const CAST_MEMORY_MS = 60 * 60 * 1000;
const CAST_MEMORY_MAX = 500;
const casts = new Map<string, { at: number; result: Promise<CastExecuteResult> }>();

const castOnce = (key: string, run: () => Promise<CastExecuteResult>): Promise<CastExecuteResult> => {
    const now = Date.now();
    for (const [known, cast] of casts) {
        if (now - cast.at < CAST_MEMORY_MS && casts.size < CAST_MEMORY_MAX) break;
        casts.delete(known);
    }
    const known = casts.get(key);
    if (known) return known.result;
    const result = run();
    casts.set(key, { at: now, result });
    // Nothing was saved: the same card may be tried again.
    result.catch(() => casts.delete(key));
    return result;
};

router.post('/execute', async (req: AuthRequest, res) => {
    try {
        const parsed = parseExecuteRequest(req.body);
        if (!parsed.ok) return invalid(res, parsed.issues);
        const { proposalId, action } = parsed.request;
        const familyId = req.userId!;

        if (action.kind === 'smart_home_action' && req.authKind === 'api') {
            return res.status(403).json({ success: false, error: 'api_token_forbidden' });
        }

        const result = await castOnce(`${familyId}:${proposalId}`, async () => {
            if (action.kind === 'smart_home_action') return executeSmartHome(familyId, action.items, req.actualUserId);
            const [person, isParent, categories] = await Promise.all([
                query('SELECT name FROM users WHERE id = $1', [req.actualUserId]),
                isParentAccount(req.actualUserId),
                getFamilyCategories(familyId),
            ]);
            return withTransaction((tx) => executeCast(
                tx,
                action,
                {
                    familyId,
                    actorId: req.actualUserId,
                    initial: authorOf(person.rows[0]?.name)?.initial ?? null,
                    isParent,
                    shoppingCategories: categories.shopping,
                },
                (entity, change) => broadcast(familyId, { type: 'update', entity, action: change }),
            ));
        });
        logger.info('cast_spell.cast', { kind: result.kind, saved: result.saved });
        return res.json({ success: true, data: result });
    } catch (error) {
        if (error instanceof CastConflictError) {
            return res.status(409).json({ success: false, error: 'cast_conflict', conflicts: error.conflicts });
        }
        if (error instanceof CommandRefused || error instanceof HomeAssistantError) {
            logger.warn('cast_spell.device_refused', { code: error.code, reason: error.message });
            return res.status(COMMAND_STATUS[error.code]).json({ success: false, error: error.code });
        }
        logger.error('cast_spell.execute_error', { error: error instanceof Error ? error.message : String(error) });
        return res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

export default router;
