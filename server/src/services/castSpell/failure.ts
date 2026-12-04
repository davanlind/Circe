// Cast a Spell: what went wrong, said twice. To the server's log in full, and to
// the drawer as a code it has words for, with a short technical detail that is
// safe to show: no key, no address, no household data.

import type { CastFailureCode } from '@openfamily/shared';
import { AiError, AiRateLimitError, AiTimeoutError } from '../ai';

export class SpellNotConfiguredError extends Error {
    constructor() {
        super('SPELL_AI_NOT_CONFIGURED');
        this.name = 'SpellNotConfiguredError';
    }
}

/** Google answered, but with nothing to say: blocked, cut off, or empty. */
export class NoAnswerError extends AiError {
    constructor(readonly finishReason: string | null, readonly blockReason: string | null) {
        super('AI_INVALID_RESPONSE', `Gemini gave no answer (${blockReason ?? finishReason ?? 'empty'})`);
        this.name = 'NoAnswerError';
    }
}

/** LOW keeps a chat and its tool calls quick; MEDIUM thinks harder. Never MINIMAL (refused) nor HIGH (too slow here). */
export type SpellThinkingLevel = 'LOW' | 'MEDIUM';

/** Why the main model gave way to the fallback. */
export type FallbackReason = 'rate_limited' | 'timeout' | 'unavailable';

/** Where a turn was when it failed: the server log says which model and which step stalled. */
export type SpellStep = 'setup' | 'primary_turn' | 'tool_execution' | 'fallback_turn';

export interface SpellStepInfo {
    step: SpellStep;
    model: string | null;
    thinkingLevel: SpellThinkingLevel | null;
    /** Which request of the turn (1 to 6), when it was one. */
    request?: number;
    /** The tool that was running, for tool_execution. */
    tool?: string;
    /** For a fallback turn: why the main model gave way. */
    fallbackReason?: FallbackReason;
}

const STEP_INFO = Symbol('castSpellStep');

/** Marks an error with the step it happened in; the first (innermost) mark wins. */
export const atStep = (error: unknown, info: SpellStepInfo): unknown => {
    if (error && typeof error === 'object' && !(STEP_INFO in error)) {
        Object.defineProperty(error, STEP_INFO, { value: info, enumerable: false, configurable: true });
    }
    return error;
};

/** The step an error was marked with, if any. */
export const stepOf = (error: unknown): SpellStepInfo | null =>
    (error && typeof error === 'object' && STEP_INFO in error ? (error as { [STEP_INFO]: SpellStepInfo })[STEP_INFO] : null);

/** model, thinkingLevel and step for the log line; nothing when unknown. */
const stepLog = (error: unknown): Record<string, unknown> => {
    const info = stepOf(error);
    if (!info) return {};
    return Object.fromEntries(Object.entries({
        model: info.model,
        thinkingLevel: info.thinkingLevel,
        step: info.step,
        request: info.request,
        tool: info.tool,
        fallbackReason: info.fallbackReason,
    }).filter(([, value]) => value !== undefined && value !== null));
};

const BLOCKED_ENDINGS: ReadonlySet<string> = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'RECITATION', 'SPII']);

/** Google never repeats a key, but a detail shown on a wall display is not the place to rely on it. */
const withoutSecrets = (text: string): string => {
    const key = process.env.GEMINI_API_KEY?.trim();
    return (key ? text.split(key).join('[key]') : text)
        .replace(/\b(?:AIza|AQ\.)[\w.-]{10,}/g, '[key]')
        .replace(/\b(projects?)([/ :#]+)\d{5,}/gi, '$1$2[id]');
};

const MAX_DETAIL = 220;

export const safeDetail = (text: string): string => {
    const plain = withoutSecrets(text)
        .replace(/https?:\/\/([^\s/?#]+)[^\s]*/gi, '$1')
        .replace(/\s+/g, ' ')
        .trim();
    return plain.length > MAX_DETAIL ? `${plain.slice(0, MAX_DETAIL - 1)}…` : plain;
};

export interface SpellFailure {
    /** The HTTP status of Circe's own answer. */
    status: number;
    code: CastFailureCode;
    detail: string | null;
    /** Rate limits only. */
    limit: { daily: boolean; retryAfterSeconds: number | null } | null;
    /** For the server's log. */
    log: Record<string, unknown>;
}

const codeOf = (error: AiError): CastFailureCode => {
    if (error instanceof NoAnswerError) {
        if (error.blockReason || BLOCKED_ENDINGS.has(error.finishReason ?? '')) return 'AI_BLOCKED';
        return error.finishReason === 'MAX_TOKENS' ? 'AI_TRUNCATED' : 'AI_INVALID_RESPONSE';
    }
    // Our own clock ran out (one request, or the whole turn): slow, not unreachable.
    if (error instanceof AiTimeoutError) return 'AI_TIMEOUT';
    if (error.code === 'AI_PROVIDER_ERROR' && error.upstream) {
        // 400: the request itself, which asking again cannot mend. 5xx: Google's side.
        if (error.upstream.httpStatus === 400) return 'AI_REQUEST_REFUSED';
        if (error.upstream.httpStatus >= 500) return 'AI_OVERLOADED';
    }
    return error.code;
};

export const spellFailure = (error: unknown): SpellFailure => {
    if (error instanceof SpellNotConfiguredError) {
        return { status: 400, code: 'SPELL_AI_NOT_CONFIGURED', detail: null, limit: null, log: { code: 'SPELL_AI_NOT_CONFIGURED', ...stepLog(error) } };
    }
    if (error instanceof AiError) {
        const { upstream } = error;
        const code = codeOf(error);
        const answered = upstream ? [`HTTP ${upstream.httpStatus}`, upstream.status, upstream.reason].filter(Boolean).join(' ') : '';
        return {
            status: error instanceof AiRateLimitError ? 429 : error instanceof AiTimeoutError ? 504 : 502,
            code,
            detail: safeDetail([answered, upstream?.model ?? stepOf(error)?.model, error.message].filter(Boolean).join(' · ')),
            limit: error instanceof AiRateLimitError ? { daily: error.daily, retryAfterSeconds: error.retryAfterSeconds } : null,
            log: {
                code,
                ...(upstream ? { httpStatus: upstream.httpStatus, googleStatus: upstream.status, googleReason: upstream.reason, model: upstream.model } : {}),
                ...(error instanceof NoAnswerError ? { finishReason: error.finishReason, blockReason: error.blockReason } : {}),
                ...(error instanceof AiRateLimitError ? { daily: error.daily, retryAfterSeconds: error.retryAfterSeconds } : {}),
                ...(error instanceof AiTimeoutError ? { timeoutMs: error.timeoutMs } : {}),
                // The model of the step that failed, its thinking level and the step itself.
                ...stepLog(error),
                reason: withoutSecrets(error.message),
            },
        };
    }
    // Circe's own fault. Its message may hold SQL or household data: the log
    // has it, the browser gets the kind of error (and PostgreSQL's code).
    const name = error instanceof Error ? error.name : 'Error';
    const pgCode = (error as { code?: unknown } | null)?.code;
    return {
        status: 500,
        code: 'SPELL_INTERNAL',
        detail: typeof pgCode === 'string' && /^\w{3,20}$/.test(pgCode) ? `${name} ${pgCode}` : name,
        limit: null,
        log: {
            code: 'SPELL_INTERNAL',
            ...stepLog(error),
            reason: withoutSecrets(error instanceof Error ? error.message : String(error)),
            ...(error instanceof Error && error.stack ? { stack: withoutSecrets(error.stack) } : {}),
        },
    };
};
