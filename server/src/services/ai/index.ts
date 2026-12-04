// Local-first AI assistant — provider abstraction.
//
// A single entry point, aiComplete(), takes a system prompt, a user prompt and
// a JSON schema, dispatches to the configured provider (Ollama / OpenAI-compatible /
// Anthropic / Google Gemini) and returns a PARSED JSON object. The model output is never trusted:
// callers must still structurally validate the result.

import { ollamaComplete } from './ollama';
import { openaiComplete } from './openai';
import { anthropicComplete } from './anthropic';
import { geminiComplete } from './gemini';

export type AiProvider = 'ollama' | 'openai' | 'anthropic' | 'gemini';

export interface AiSettings {
    provider: AiProvider;
    /** Base URL (ollama / openai-compatible only — ignored for anthropic and gemini). */
    base_url: string | null;
    /** Decrypted API key (openai / anthropic / gemini — never needed for ollama). */
    api_key: string | null;
    model: string;
}

export interface AiCompletionRequest {
    system: string;
    user: string;
    /** JSON schema of the expected response object (additionalProperties:false everywhere). */
    jsonSchema: Record<string, unknown>;
    /** Overrides the shared timeout: the connection test lets a model load first. */
    timeoutMs?: number;
}

export type AiErrorCode =
    | 'AI_UNREACHABLE'
    | 'AI_CONNECTION_DROPPED'
    | 'AI_UNAUTHORIZED'
    | 'AI_MODEL_NOT_FOUND'
    | 'AI_INVALID_RESPONSE'
    | 'AI_PROVIDER_ERROR'
    // Circe (Cast a Spell): HTTP 429. The other calls keep AI_PROVIDER_ERROR.
    | 'AI_RATE_LIMITED';

/** What the provider itself answered, for the log and Cast a Spell's technical detail. */
export interface AiUpstream {
    httpStatus: number;
    /** Google's status word, e.g. INVALID_ARGUMENT; '' when it gave none. */
    status: string;
    /** Google's machine-readable reason, e.g. API_KEY_INVALID; '' when it gave none. */
    reason: string;
    model: string;
}

export class AiError extends Error {
    constructor(public code: AiErrorCode, message: string, readonly upstream: AiUpstream | null = null) {
        super(message);
        this.name = 'AiError';
    }
}

/** The provider answered HTTP 429: too many requests for now, or for today. */
export class AiRateLimitError extends AiError {
    constructor(
        message: string,
        /** When to try again, if the provider said so. */
        readonly retryAfterSeconds: number | null = null,
        /** The limit is the day's quota, not the minute's. */
        readonly daily = false,
        upstream: AiUpstream | null = null,
    ) {
        super('AI_RATE_LIMITED', message, upstream);
        this.name = 'AiRateLimitError';
    }
}

/**
 * Circe: the provider did not answer in time (our own abort fired). Still
 * AI_UNREACHABLE for the assistant's routes, so their words do not change;
 * Cast a Spell tells it apart, falls back on another model and says "too slow".
 */
export class AiTimeoutError extends AiError {
    constructor(readonly timeoutMs: number, message = `The AI provider did not answer within ${Math.round(timeoutMs / 1000)} s`) {
        super('AI_UNREACHABLE', message);
        this.name = 'AiTimeoutError';
    }
}

/** All providers share the same hard timeout. */
export const AI_TIMEOUT_MS = 60_000;
/** The connection test waits longer: the first call to a local model loads it. */
export const AI_TEST_TIMEOUT_MS = 180_000;

export const DEFAULT_BASE_URLS: Record<AiProvider, string | null> = {
    ollama: 'http://localhost:11434',
    openai: 'https://api.openai.com',
    anthropic: null,
    gemini: null,
};

/**
 * fetch() with the shared 60s AbortController timeout AND SSRF-safe redirect
 * handling: redirects are followed manually and re-validated on every hop
 * (safeFetch), so a user-set base_url cannot 302 the server to a blocked /
 * internal / cloud-metadata address that bypassed the initial guard. The base
 * URL itself is still validated by each provider before calling aiFetch.
 * Network-level failures are mapped to AI_UNREACHABLE with a readable message.
 *
 * Imported lazily to avoid a circular import (safeFetch imports AI_TIMEOUT_MS
 * from this module).
 */
export async function aiFetch(url: string, init: RequestInit, timeoutMs: number = AI_TIMEOUT_MS): Promise<Response> {
    const { safeFetch } = await import('../../lib/safeFetch');
    const startedAt = Date.now();
    try {
        // LAN/private targets stay legitimate here (local Ollama, LM Studio…);
        // the guard always blocks metadata endpoints regardless.
        return await safeFetch(url, { ...init, timeoutMs });
    } catch (error) {
        throw describeFetchFailure(error, url, Date.now() - startedAt, timeoutMs);
    }
}

const TLS_CODES = ['CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'ERR_TLS_CERT_ALTNAME_INVALID'];

/**
 * What went wrong on the way to the provider, said precisely. The settings page
 * shows this text, and "cannot reach" covers very different situations: nothing
 * listening, an unknown host, a connection that a proxy in between cut after its
 * own timeout, a model that crashed mid-answer. fetch() wraps the real reason in
 * its `cause`.
 */
export function describeFetchFailure(error: unknown, url: string, elapsedMs: number, timeoutMs: number): AiError {
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
        return new AiTimeoutError(timeoutMs);
    }
    const cause = error instanceof Error ? (error as { cause?: unknown }).cause : undefined;
    const causeMessage = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '';
    const code = String((cause as { code?: unknown })?.code ?? (error as { code?: unknown })?.code ?? '');
    const text = `${causeMessage} ${error instanceof Error ? error.message : String(error)}`.toLowerCase();
    let host = url;
    try {
        host = new URL(url).host;
    } catch {
        // Keep the address as given.
    }
    const elapsed = `${Math.round(elapsedMs / 1000)} s`;

    if (code === 'ECONNREFUSED') {
        return new AiError('AI_UNREACHABLE', `Connection refused by ${host}: nothing is listening at that address`);
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
        return new AiError('AI_UNREACHABLE', `Host name not found: ${host}`);
    }
    if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'UND_ERR_SOCKET' || text.includes('other side closed') || text.includes('socket hang up')) {
        return new AiError('AI_CONNECTION_DROPPED', `${host} dropped the connection after ${elapsed}, before answering`);
    }
    if (code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') {
        return new AiError('AI_UNREACHABLE', `${host} cannot be reached (${code})`);
    }
    if (TLS_CODES.includes(code) || code.startsWith('ERR_TLS') || code.startsWith('ERR_SSL')) {
        return new AiError('AI_UNREACHABLE', `TLS certificate of ${host} refused (${code})`);
    }
    const detail = causeMessage || (error instanceof Error ? error.message : String(error)) || 'AI provider unreachable';
    return new AiError('AI_UNREACHABLE', code ? `${detail} (${code})` : detail);
}

/**
 * Defensive JSON extraction: strips markdown code fences, then parses the
 * substring between the first '{' and the last '}'. Models occasionally wrap
 * their JSON in prose even when asked not to.
 */
export function extractJson(text: string): Record<string, unknown> {
    const withoutFences = text.replace(/```(?:json)?/gi, '');
    const start = withoutFences.indexOf('{');
    const end = withoutFences.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) {
        throw new AiError('AI_INVALID_RESPONSE', 'La réponse du modèle ne contient pas de JSON');
    }
    try {
        const parsed = JSON.parse(withoutFences.slice(start, end + 1));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            throw new Error('not an object');
        }
        return parsed as Record<string, unknown>;
    } catch {
        throw new AiError('AI_INVALID_RESPONSE', 'La réponse du modèle est un JSON invalide');
    }
}

export interface TokenUsage {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
}

export interface AiCompletionWithUsageResult {
    data: Record<string, unknown>;
    usage: TokenUsage | null;
}

/** Single entry point: run a JSON completion through the configured provider. */
export async function aiComplete(
    settings: AiSettings,
    request: AiCompletionRequest
): Promise<Record<string, unknown>> {
    const { data } = await aiCompleteWithUsage(settings, request);
    return data;
}

/** Variant of aiComplete that also returns token usage metrics alongside the data object. */
export async function aiCompleteWithUsage(
    settings: AiSettings,
    request: AiCompletionRequest
): Promise<AiCompletionWithUsageResult> {
    switch (settings.provider) {
        case 'ollama':
            return ollamaComplete(settings, request);
        case 'openai':
            return openaiComplete(settings, request);
        case 'anthropic':
            return anthropicComplete(settings, request);
        case 'gemini':
            return geminiComplete(settings, request);
        default:
            throw new AiError('AI_PROVIDER_ERROR', `Fournisseur IA inconnu: ${settings.provider}`);
    }
}
