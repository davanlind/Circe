// Cast a Spell: one turn of the conversation with Gemini.
//
// Gemini may call tools several times before it answers. Read tools run here
// and their results go back to it. Write tools only become proposals: this
// module holds a read-only handle on the database and never imports the code
// that saves (execute.ts).
//
// When the main model answers HTTP 429, 503 or 504, or does not answer one
// step within STEP_TIMEOUT_MS, the whole turn starts again on
// GEMINI_SPELL_FALLBACK_MODEL: a turn cannot be handed over half way, because
// the thought signatures of one model mean nothing to another. Nothing is lost
// or doubled, since a turn changes nothing. Both share one deadline
// (TURN_TIMEOUT_MS), below the client's and the proxy's own limits.

import type {
    CastCardNote,
    CastChatMessage,
    CastChatRequest,
    CastChatResponse,
    CastProposal,
    CastReadTool,
    CastSource,
    GeminiModelSource,
} from '@openfamily/shared';
import { query, type QueryFn } from '../../db';
import { parseHouseholdPreferences } from '../../lib/householdPreferences';
import logger from '../../lib/logger';
import { dayInZone } from '../../lib/timeZone';
import { getFamilyCategories } from '../../routes/categories';
import { AiError, AiRateLimitError, AiTimeoutError, type AiSettings } from '../ai';
import { geminiChat, type GeminiContent, type GeminiPart } from '../ai/gemini';
import { assistantGeminiModel, resolveGeminiAi } from '../ai/receipt';
import {
    atStep,
    NoAnswerError,
    SpellNotConfiguredError,
    stepOf,
    type FallbackReason,
    type SpellStepInfo,
    type SpellThinkingLevel,
} from './failure';

export type { FallbackReason, SpellStep, SpellStepInfo, SpellThinkingLevel } from './failure';
import { buildProposal, type ProposalOutcome } from './proposals';
import { buildSpellPrompt, spellTimeZone } from './prompt';
import { readOnly, runReadTool, type CastContext } from './readTools';
import { functionDeclarations, isReadTool, isSmartHomeTool, isWriteTool, issuesOf, TOOLS, withoutBlanks } from './schemas';

export const DEFAULT_SPELL_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_SPELL_FALLBACK_MODEL = 'gemini-3.8-flash';

/** Calls to Gemini in one turn: look things up, propose, answer. */
const MAX_STEPS = 6;
const MAX_TOOL_CALLS = 24;
const MAX_PROPOSALS = 6;
/** One request to Gemini. Past it, the main model gives way to the fallback. */
export const STEP_TIMEOUT_MS = 28_000;
/**
 * The whole turn, fallback included: tools, several requests, the beach
 * sub-call. Below the drawer's own wait (100 s, client/src/contexts/CastSpellContext.tsx),
 * the route's guard (CHAT_RESPONSE_GUARD_MS) and nginx's 300 s on /api.
 */
export const TURN_TIMEOUT_MS = 90_000;
/** Less than this left after the main model, and the fallback is not worth starting. */
const MIN_FALLBACK_MS = 8_000;
/** The end of a long conversation is what matters, and what is paid for. */
const HISTORY_MESSAGES = 24;

export const DEFAULT_SPELL_THINKING_LEVEL: SpellThinkingLevel = 'LOW';

/** GEMINI_SPELL_THINKING_LEVEL, LOW or MEDIUM in any case; anything else is LOW. */
export const spellThinkingLevel = (env: NodeJS.ProcessEnv = process.env): SpellThinkingLevel => {
    const asked = env.GEMINI_SPELL_THINKING_LEVEL?.trim().toUpperCase();
    return asked === 'MEDIUM' || asked === 'LOW' ? asked : DEFAULT_SPELL_THINKING_LEVEL;
};

export interface SpellAiConfig {
    model: string;
    /** 'env': GEMINI_SPELL_MODEL; 'assistant': the Assistant model saved in Settings; 'default': Circe's. */
    modelSource: GeminiModelSource;
    /** Null: no fallback, a 429 or a timeout is told to the person. */
    fallbackModel: string | null;
    /** Sent on every request of the turn, on both models. */
    thinkingLevel: SpellThinkingLevel;
    searchGrounding: boolean;
}

/** Why the main model should give way to the fallback, or null when the fallback would not help. */
export const fallbackReasonOf = (error: unknown): FallbackReason | null => {
    if (error instanceof AiRateLimitError) return 'rate_limited';
    if (error instanceof AiTimeoutError) return 'timeout';
    if (error instanceof AiError && (error.upstream?.httpStatus === 503 || error.upstream?.httpStatus === 504)) return 'unavailable';
    return null;
};

/**
 * The model of Cast a Spell: the server's GEMINI_SPELL_MODEL first, then the
 * Assistant model saved in Settings (Google Gemini, assistant on), then
 * Circe's default.
 */
export const spellAiConfig = (env: NodeJS.ProcessEnv = process.env, assistantModel?: string | null): SpellAiConfig => {
    const fromEnv = env.GEMINI_SPELL_MODEL?.trim();
    const fromSettings = assistantModel?.trim();
    const model = fromEnv || fromSettings || DEFAULT_SPELL_MODEL;
    // Not set at all: the default. Set to nothing: no fallback.
    const fallback = env.GEMINI_SPELL_FALLBACK_MODEL === undefined ? DEFAULT_SPELL_FALLBACK_MODEL : env.GEMINI_SPELL_FALLBACK_MODEL.trim();
    return {
        model,
        modelSource: fromEnv ? 'env' : fromSettings ? 'assistant' : 'default',
        fallbackModel: fallback && fallback !== model ? fallback : null,
        thinkingLevel: spellThinkingLevel(env),
        searchGrounding: /^(?:true|1|yes|on)$/i.test(env.GEMINI_ENABLE_SEARCH_GROUNDING?.trim() ?? ''),
    };
};

/** spellAiConfig with the family's saved Assistant model (only read when .env does not decide). */
export const resolveSpellAiConfig = async (familyId: string, env: NodeJS.ProcessEnv = process.env): Promise<SpellAiConfig> =>
    spellAiConfig(env, env.GEMINI_SPELL_MODEL?.trim() ? null : await assistantGeminiModel(familyId));

// ─── The conversation, as Gemini reads it ────────────────────────────────────

const cardNotes = (cards: readonly CastCardNote[]): string => [
    '[From the app, not typed by the person. The cards shown so far:]',
    ...cards.map((card) => `- ${card.kind} (${card.status === 'waiting' ? 'waiting for the person' : card.status}): ${card.summary}`),
].join('\n');

/**
 * The messages as alternating user and model contents. A question that failed
 * and was asked again makes two user messages in a row: they are joined.
 */
export const toContents = (messages: readonly CastChatMessage[], cards: readonly CastCardNote[] = []): GeminiContent[] => {
    const contents: GeminiContent[] = [];
    for (const message of messages.slice(-HISTORY_MESSAGES)) {
        const text = message.text.trim();
        if (!text) continue;
        const role = message.role === 'user' ? 'user' : 'model';
        const last = contents[contents.length - 1];
        if (last?.role === role) last.parts.push({ text });
        // The conversation opens with the person.
        else if (last || role === 'user') contents.push({ role, parts: [{ text }] });
    }
    if (cards.length > 0 && contents.length > 0) contents[contents.length - 1].parts.unshift({ text: cardNotes(cards) });
    return contents;
};

// ─── One turn on one model ───────────────────────────────────────────────────

interface TurnInput {
    system: string;
    contents: readonly GeminiContent[];
    context: CastContext;
    shoppingCategories: readonly string[];
    searchGrounding: boolean;
    /** False for an API token, which may not reach the family's devices. */
    smartHome: boolean;
    deadline: number;
}

interface TurnResult {
    reply: string;
    proposals: CastProposal[];
    toolsUsed: CastReadTool[];
    sources: CastSource[];
}

/** Nothing was said, but the same question may well work a second time. */
const RETRIED_ENDINGS: ReadonlySet<string> = new Set(['MALFORMED_FUNCTION_CALL', 'UNEXPECTED_TOOL_CALL']);

const spokenText = (parts: readonly GeminiPart[]): string =>
    parts.filter((part) => !part.thought && typeof part.text === 'string').map((part) => part.text).join('').trim();

interface TurnRun {
    step: 'primary_turn' | 'fallback_turn';
    thinkingLevel: SpellThinkingLevel;
    fallbackReason?: FallbackReason;
}

const runTurn = async (settings: AiSettings, input: TurnInput, run: TurnRun): Promise<TurnResult> => {
    const where = (more: Partial<SpellStepInfo> = {}): SpellStepInfo => ({
        step: run.step,
        model: settings.model,
        thinkingLevel: run.thinkingLevel,
        ...(run.fallbackReason ? { fallbackReason: run.fallbackReason } : {}),
        ...more,
    });
    const contents: GeminiContent[] = [...input.contents];
    const proposals: CastProposal[] = [];
    const toolsUsed = new Set<CastReadTool>();
    const sources: CastSource[] = [];
    const tools: Array<Record<string, unknown>> = [
        ...(input.searchGrounding ? [{ googleSearch: {} }] : []),
        { functionDeclarations: functionDeclarations({ smartHome: input.smartHome }) },
    ];
    let reply = '';
    let toolCalls = 0;
    /** Why there is no answer, should there be none. */
    let ending: { finishReason: string | null; blockReason: string | null } = { finishReason: null, blockReason: null };

    const answerCall = async (call: NonNullable<GeminiPart['functionCall']>): Promise<{ response: Record<string, unknown>; proposed: boolean }> => {
        const name = call.name ?? '';
        toolCalls += 1;
        if (toolCalls > MAX_TOOL_CALLS) return { response: { error: 'too_many_tool_calls: answer with what you know' }, proposed: false };
        if ((!isReadTool(name) && !isWriteTool(name)) || (!input.smartHome && isSmartHomeTool(name))) {
            return { response: { error: 'unknown_tool' }, proposed: false };
        }
        const args = TOOLS[name].args.safeParse(withoutBlanks(call.args ?? {}));
        if (!args.success) return { response: { error: 'invalid_arguments', issues: issuesOf(args.error) }, proposed: false };

        if (isReadTool(name)) {
            toolsUsed.add(name);
            try {
                return { response: await runReadTool(name, args.data, input.context), proposed: false };
            } catch (error) {
                // One source that cannot be read (the forecast, say) must not end the conversation.
                logger.warn('cast_spell.tool_failed', { tool: name, error: error instanceof Error ? error.message : String(error) });
                return { response: { error: 'this information cannot be read right now: tell the person, and answer with the rest' }, proposed: false };
            }
        }

        if (proposals.length >= MAX_PROPOSALS) return { response: { error: 'too_many_cards: let the person decide on these first' }, proposed: false };
        let outcome: ProposalOutcome;
        try {
            outcome = await buildProposal(name, args.data, input.context, input.shoppingCategories);
        } catch (error) {
            logger.warn('cast_spell.tool_failed', { tool: name, error: error instanceof Error ? error.message : String(error) });
            return { response: { error: 'this card cannot be prepared right now: tell the person to try again in a moment' }, proposed: false };
        }
        if (!outcome.ok) return { response: { error: outcome.error, ...outcome.details }, proposed: false };
        proposals.push(outcome.proposal);
        return {
            response: {
                status: 'waiting_for_the_person',
                saved: false,
                card: outcome.proposal,
                ...(outcome.note ? { note: outcome.note } : {}),
            },
            proposed: !outcome.note,
        };
    };

    for (let step = 1; step <= MAX_STEPS; step += 1) {
        const left = input.deadline - Date.now();
        if (left <= 1000) {
            ending = { finishReason: 'TURN_TIMEOUT', blockReason: null };
            break;
        }
        const last = step === MAX_STEPS;
        let result: Awaited<ReturnType<typeof geminiChat>>;
        try {
            result = await geminiChat(settings, {
                system: input.system,
                contents,
                tools,
                ...(input.searchGrounding
                    // Google Search beside our own tools: its calls travel in the conversation,
                    // and the function calling mode must be left alone.
                    ? { toolConfig: { includeServerSideToolInvocations: true } }
                    // The last step has to be an answer, not one more look.
                    : last ? { toolConfig: { functionCallingConfig: { mode: 'NONE' } } } : {}),
                // Always explicit: left out, Gemini 4 would think at its own (slow) default.
                thinkingLevel: run.thinkingLevel,
                timeoutMs: Math.min(STEP_TIMEOUT_MS, left),
            });
        } catch (error) {
            throw atStep(error, where({ request: step }));
        }
        for (const source of result.sources) {
            if (sources.length < 8 && !sources.some((known) => known.url === source.url)) sources.push(source);
        }
        ending = { finishReason: result.finishReason, blockReason: result.blockReason };
        const parts = result.content?.parts ?? [];
        const text = spokenText(parts);
        if (text) reply = text;
        const calls = parts.flatMap((part) => (part.functionCall ? [part.functionCall] : []));
        if (!result.content || calls.length === 0) {
            // A call Gemini could not write properly: ask again, while the turn has steps left.
            if (!text && !last && RETRIED_ENDINGS.has(result.finishReason ?? '')) continue;
            break;
        }

        // The model's message goes back exactly as it came (thought signatures),
        // then every result together, in the order of the calls.
        contents.push(result.content);
        const responses: GeminiPart[] = [];
        let onlyCards = true;
        for (const call of calls) {
            let answered: Awaited<ReturnType<typeof answerCall>>;
            try {
                answered = await answerCall(call);
            } catch (error) {
                throw atStep(error, where({ step: 'tool_execution', request: step, tool: call.name ?? '' }));
            }
            const { response, proposed } = answered;
            if (!proposed) onlyCards = false;
            responses.push({ functionResponse: { ...(call.id ? { id: call.id } : {}), name: call.name ?? '', response } });
        }
        contents.push({ role: 'user', parts: responses });
        // The cards are made and the words that go with them are written: one
        // request fewer out of the free tier's daily allowance.
        if (onlyCards && text) break;
    }

    if (!reply && proposals.length === 0) {
        if (ending.finishReason === 'TURN_TIMEOUT') {
            throw atStep(new AiTimeoutError(TURN_TIMEOUT_MS, `Cast a Spell ran out of time: ${TURN_TIMEOUT_MS / 1000} s for the whole turn`), where());
        }
        throw atStep(new NoAnswerError(ending.finishReason, ending.blockReason), where());
    }
    return { reply, proposals, toolsUsed: [...toolsUsed], sources };
};

// ─── The turn, with the fallback model ───────────────────────────────────────

/** Answers the last message of a conversation. Changes nothing. */
export const castChat = async (
    familyId: string,
    request: CastChatRequest,
    options: { now?: Date; run?: QueryFn; smartHome?: boolean } = {},
): Promise<CastChatResponse> => {
    const now = options.now ?? new Date();
    const startedAt = Date.now();
    const smartHome = options.smartHome ?? true;
    let known: SpellAiConfig | null = null;
    let setup: Awaited<ReturnType<typeof prepareTurn>>;
    try {
        known = await resolveSpellAiConfig(familyId);
        setup = await prepareTurn(familyId, request, known, now, smartHome, options.run, startedAt);
    } catch (error) {
        throw atStep(error, { step: 'setup', model: known?.model ?? null, thinkingLevel: known?.thinkingLevel ?? null });
    }
    const config: SpellAiConfig = known;
    const { ai, input } = setup;
    const thinkingLevel = config.thinkingLevel;

    try {
        const turn = await runTurn(ai.settings, input, { step: 'primary_turn', thinkingLevel });
        return { ...turn, model: config.model, fallbackUsed: false };
    } catch (error) {
        const reason = fallbackReasonOf(error);
        const left = input.deadline - Date.now();
        if (!reason || !config.fallbackModel || left < MIN_FALLBACK_MS) throw error;
        const failed = stepOf(error);
        logger.warn('cast_spell.fallback', {
            model: config.model,
            fallback: config.fallbackModel,
            reason,
            thinkingLevel,
            step: failed?.step ?? 'primary_turn',
            request: failed?.request,
            leftMs: left,
            ...(error instanceof AiRateLimitError ? { daily: error.daily } : {}),
        });
        const turn = await runTurn({ ...ai.settings, model: config.fallbackModel }, input, { step: 'fallback_turn', thinkingLevel, fallbackReason: reason });
        return { ...turn, model: config.fallbackModel, fallbackUsed: true };
    }
};

/** Everything a turn needs before Gemini is asked. Throws SpellNotConfiguredError without a key. */
const prepareTurn = async (
    familyId: string,
    request: CastChatRequest,
    config: SpellAiConfig,
    now: Date,
    smartHome: boolean,
    run: QueryFn | undefined,
    startedAt: number,
) => {
    const ai = await resolveGeminiAi(familyId, config.model);
    if (!ai) throw new SpellNotConfiguredError();

    const read = readOnly(run ?? query);
    const [family, categories] = await Promise.all([
        read('SELECT timezone, household_prefs FROM users WHERE id = $1', [familyId]),
        getFamilyCategories(familyId),
    ]);
    const zone = spellTimeZone(family.rows[0]?.timezone);
    const input: TurnInput = {
        system: buildSpellPrompt({
            now,
            zone,
            units: parseHouseholdPreferences(family.rows[0]?.household_prefs).units,
            language: request.language ?? 'en',
            shoppingCategories: categories.shopping,
            searchGrounding: config.searchGrounding,
            smartHome,
        }),
        contents: toContents(request.messages, request.cards),
        context: { familyId, read, now, today: dayInZone(now, zone) },
        shoppingCategories: categories.shopping,
        searchGrounding: config.searchGrounding,
        smartHome,
        // From when the question arrived: the setup counts too.
        deadline: startedAt + TURN_TIMEOUT_MS,
    };
    return { ai, input };
};
