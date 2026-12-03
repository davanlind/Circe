// Cast a Spell: what went wrong, said twice. To the server's log in full, and to
// the drawer as a code it has words for, with a short technical detail that is
// safe to show: no key, no address, no household data.

import type { CastFailureCode } from '@openfamily/shared';
import { AiError, AiRateLimitError } from '../ai';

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
    if (error.code === 'AI_PROVIDER_ERROR' && error.upstream) {
        // 400: the request itself, which asking again cannot mend. 5xx: Google's side.
        if (error.upstream.httpStatus === 400) return 'AI_REQUEST_REFUSED';
        if (error.upstream.httpStatus >= 500) return 'AI_OVERLOADED';
    }
    return error.code;
};

export const spellFailure = (error: unknown): SpellFailure => {
    if (error instanceof SpellNotConfiguredError) {
        return { status: 400, code: 'SPELL_AI_NOT_CONFIGURED', detail: null, limit: null, log: { code: 'SPELL_AI_NOT_CONFIGURED' } };
    }
    if (error instanceof AiError) {
        const { upstream } = error;
        const code = codeOf(error);
        const answered = upstream ? [`HTTP ${upstream.httpStatus}`, upstream.status, upstream.reason].filter(Boolean).join(' ') : '';
        return {
            status: error instanceof AiRateLimitError ? 429 : 502,
            code,
            detail: safeDetail([answered, upstream?.model, error.message].filter(Boolean).join(' · ')),
            limit: error instanceof AiRateLimitError ? { daily: error.daily, retryAfterSeconds: error.retryAfterSeconds } : null,
            log: {
                code,
                ...(upstream ? { httpStatus: upstream.httpStatus, googleStatus: upstream.status, googleReason: upstream.reason, model: upstream.model } : {}),
                ...(error instanceof NoAnswerError ? { finishReason: error.finishReason, blockReason: error.blockReason } : {}),
                ...(error instanceof AiRateLimitError ? { daily: error.daily, retryAfterSeconds: error.retryAfterSeconds } : {}),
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
            reason: withoutSecrets(error instanceof Error ? error.message : String(error)),
            ...(error instanceof Error && error.stack ? { stack: withoutSecrets(error.stack) } : {}),
        },
    };
};
