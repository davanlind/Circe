// Google Gemini provider — direct REST call to the Gemini API, no SDK.
//
// The key travels in the x-goog-api-key header and never in the URL, so it
// cannot end up in a proxy or access log. Structured output is requested with
// the same JSON schema the other providers receive (responseJsonSchema takes
// standard JSON Schema, including additionalProperties:false), so Gemini plugs
// into the same validated completion pipeline.

import {
    AiError,
    AiRateLimitError,
    aiFetch,
    extractJson,
    type AiSettings,
    type AiCompletionRequest,
    type AiUpstream,
    type TokenUsage,
} from './index';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** A file sent to Gemini next to the prompt (a receipt photo or PDF), inline as base64. */
export interface GeminiInlineFile {
    mimeType: string;
    data: Buffer;
}

export async function geminiComplete(
    settings: AiSettings,
    request: AiCompletionRequest
): Promise<{ data: Record<string, unknown>; usage: TokenUsage | null }> {
    return geminiGenerate(settings, request, []);
}

/**
 * The same structured completion with files attached (Circe: receipt OCR).
 * Gemini reads images (JPEG, PNG, WebP, HEIC/HEIF) and PDFs natively; the
 * files go first, then the instruction, as Google recommends.
 */
export async function geminiCompleteWithFiles(
    settings: AiSettings,
    request: AiCompletionRequest,
    files: readonly GeminiInlineFile[]
): Promise<{ data: Record<string, unknown>; usage: TokenUsage | null }> {
    return geminiGenerate(settings, request, files);
}

async function geminiGenerate(
    settings: AiSettings,
    request: AiCompletionRequest,
    files: readonly GeminiInlineFile[]
): Promise<{ data: Record<string, unknown>; usage: TokenUsage | null }> {
    const { text, usage } = await geminiRequest(
        settings,
        request.system,
        request.user,
        { responseMimeType: 'application/json', responseJsonSchema: request.jsonSchema },
        files,
        request.timeoutMs,
    );
    // Structured output already guarantees valid JSON, but stay defensive anyway.
    return { data: extractJson(text), usage };
}

/** Circe: a structured request in Gemini's OpenAPI schema dialect (generationConfig.responseSchema). */
export interface GeminiSchemaRequest {
    system: string;
    user: string;
    /** OpenAPI-subset schema: type OBJECT/ARRAY/STRING/NUMBER/INTEGER/BOOLEAN, nullable, enum, required. */
    responseSchema: Record<string, unknown>;
    timeoutMs?: number;
}

export interface GeminiTextResult {
    /** The model's answer as sent: JSON text, which the caller parses and checks. */
    text: string;
    /** STOP, MAX_TOKENS, SAFETY...; null when Google gave none. */
    finishReason: string | null;
    usage: TokenUsage | null;
}

/**
 * Circe (Receipt Scanner): the same call with `responseMimeType:
 * "application/json"` and an explicit `responseSchema`, returning the raw
 * text so the caller can repair a cut-off answer instead of losing it.
 */
export async function geminiGenerateText(
    settings: AiSettings,
    request: GeminiSchemaRequest,
    files: readonly GeminiInlineFile[] = []
): Promise<GeminiTextResult> {
    return geminiRequest(
        settings,
        request.system,
        request.user,
        { responseMimeType: 'application/json', responseSchema: request.responseSchema },
        files,
        request.timeoutMs,
    );
}

/** Thinking levels Circe ever sends. Gemini 4 refuses MINIMAL, and has no thinking budget. */
export type GeminiThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH';

/** Gemini 4 models (gemini-4-hydrogen…) need thinkingLevel set on every call. */
export const isGemini4Model = (model: string): boolean => /^(?:models\/)?gemini-4(?:[.-]|$)/i.test(model.trim());

/**
 * The generationConfig of a one-shot structured request. A Gemini 4 model is
 * always given a thinking level (LOW unless the caller says otherwise), so it
 * never runs on its own default: the assistant, receipts, beach suggestions
 * and the briefing summary only reach one when a .env model names it.
 * Older models keep their own default, as before.
 */
export const geminiGenerationConfig = (
    model: string,
    config: Record<string, unknown>,
    thinkingLevel: GeminiThinkingLevel = 'LOW',
): Record<string, unknown> => (isGemini4Model(model) ? { ...config, thinkingConfig: { thinkingLevel } } : config);

async function geminiRequest(
    settings: AiSettings,
    system: string,
    user: string,
    generationConfig: Record<string, unknown>,
    files: readonly GeminiInlineFile[],
    timeoutMs: number | undefined
): Promise<GeminiTextResult> {
    const fileParts = files.map((file) => ({
        inline_data: { mime_type: file.mimeType, data: file.data.toString('base64') },
    }));
    const { response, model } = await postGenerateContent(settings, {
        system_instruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [...fileParts, { text: user }] }],
        generationConfig: geminiGenerationConfig(settings.model, generationConfig),
    }, timeoutMs);

    if (!response.ok) throw geminiFailure(response, model, await readError(response));

    const body = (await response.json().catch(() => null)) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
        usageMetadata?: {
            promptTokenCount?: number;
            candidatesTokenCount?: number;
            totalTokenCount?: number;
        };
    } | null;

    const parts = body?.candidates?.[0]?.content?.parts ?? [];
    const content = parts
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('')
        .trim();

    if (!content) {
        throw new AiError('AI_INVALID_RESPONSE', 'Google Gemini answered with nothing');
    }

    const usage = body?.usageMetadata
        ? {
              prompt_tokens: body.usageMetadata.promptTokenCount ?? 0,
              completion_tokens: body.usageMetadata.candidatesTokenCount ?? 0,
              total_tokens: body.usageMetadata.totalTokenCount ?? 0,
          }
        : null;

    const finishReason = body?.candidates?.[0]?.finishReason;
    return { text: content, finishReason: typeof finishReason === 'string' ? finishReason : null, usage };
}

/** POSTs to :generateContent with the key in its header. The caller reads the response. */
async function postGenerateContent(
    settings: AiSettings,
    body: Record<string, unknown>,
    timeoutMs: number | undefined
): Promise<{ response: Response; model: string }> {
    if (!settings.api_key) {
        throw new AiError('AI_UNAUTHORIZED', 'No Google Gemini API key');
    }
    const model = settings.model.trim();
    if (!model) {
        throw new AiError('AI_MODEL_NOT_FOUND', 'No Gemini model set');
    }
    const response = await aiFetch(`${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': settings.api_key,
        },
        body: JSON.stringify(body),
    }, timeoutMs);
    return { response, model };
}

/** Google's refusal, as one of the app's AI errors. */
function geminiFailure(response: Response, model: string, { message, status, reason }: GeminiErrorBody): AiError {
    const upstream: AiUpstream = { httpStatus: response.status, status, reason, model };
    // A bad key is NOT a 401 on this API: Google answers 400 INVALID_ARGUMENT
    // with reason API_KEY_INVALID (verified against the live endpoint), so the
    // structured status and reason are checked before the HTTP code.
    if (
        response.status === 401 ||
        response.status === 403 ||
        reason === 'API_KEY_INVALID' ||
        status === 'UNAUTHENTICATED' ||
        status === 'PERMISSION_DENIED'
    ) {
        return new AiError('AI_UNAUTHORIZED', message || 'Google Gemini refused the API key', upstream);
    }
    // Unknown model: 404 NOT_FOUND, "models/x is not found for API version
    // v1beta, or is not supported for generateContent".
    if (
        response.status === 404 ||
        status === 'NOT_FOUND' ||
        (/model/i.test(message) && /not found|not supported|does not exist/i.test(message))
    ) {
        return new AiError('AI_MODEL_NOT_FOUND', message || `Unknown Gemini model: ${model}`, upstream);
    }
    return new AiError('AI_PROVIDER_ERROR', message || `Google Gemini answered HTTP ${response.status}`, upstream);
}

// ─── Circe: a conversation with tools (Cast a Spell) ─────────────────────────

/**
 * One part of a message. Only the fields Circe reads are named: everything
 * else Google puts on it (thoughtSignature above all) is carried back as it
 * came, since a changed or missing signature is refused with a 400.
 */
export interface GeminiPart {
    text?: string;
    /** A summary of the model's thinking, never shown. */
    thought?: boolean;
    functionCall?: { id?: string; name?: string; args?: Record<string, unknown> };
    functionResponse?: { id?: string; name: string; response: Record<string, unknown> };
    [field: string]: unknown;
}

export interface GeminiContent {
    role: 'user' | 'model';
    parts: GeminiPart[];
}

export interface GeminiChatRequest {
    system: string;
    contents: GeminiContent[];
    tools: Array<Record<string, unknown>>;
    toolConfig?: Record<string, unknown>;
    /** Always sent. Gemini 4 refuses MINIMAL, and has no thinking budget. */
    thinkingLevel: GeminiThinkingLevel;
    timeoutMs?: number;
}

export interface GeminiChatResult {
    /** The model's message, untouched, to send back as is; null when it said nothing. */
    content: GeminiContent | null;
    finishReason: string | null;
    /** Why the prompt was refused, or null. */
    blockReason: string | null;
    /** The web pages behind a grounded answer. */
    sources: Array<{ title: string; url: string }>;
}

/**
 * The body of one step. The generation settings are written here and nowhere
 * else, so no caller can add what Gemini 4 refuses or ignores: temperature,
 * topP and topK are out, and so is maxOutputTokens, because thinking counts
 * towards it (left alone, the model's own 65,536 applies).
 */
export const geminiChatBody = (request: GeminiChatRequest): Record<string, unknown> => ({
    systemInstruction: { parts: [{ text: request.system }] },
    contents: request.contents,
    tools: request.tools,
    ...(request.toolConfig ? { toolConfig: request.toolConfig } : {}),
    generationConfig: { thinkingConfig: { thinkingLevel: request.thinkingLevel } },
});

/** One step of a conversation with function calling. HTTP 429 is an AiRateLimitError. */
export async function geminiChat(settings: AiSettings, request: GeminiChatRequest): Promise<GeminiChatResult> {
    const { response, model } = await postGenerateContent(settings, geminiChatBody(request), request.timeoutMs);

    if (!response.ok) {
        const error = await readError(response);
        if (response.status === 429) {
            throw new AiRateLimitError(
                error.message || 'Google Gemini: HTTP 429',
                error.retryAfterSeconds,
                error.daily,
                { httpStatus: 429, status: error.status, reason: error.reason, model },
            );
        }
        throw geminiFailure(response, model, error);
    }

    const body = (await response.json().catch(() => null)) as {
        candidates?: Array<{
            content?: { parts?: GeminiPart[] };
            finishReason?: string;
            groundingMetadata?: { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> };
        }>;
        promptFeedback?: { blockReason?: string };
    } | null;
    const candidate = body?.candidates?.[0];
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
    const sources = (candidate?.groundingMetadata?.groundingChunks ?? [])
        .map((chunk) => ({ title: chunk.web?.title ?? chunk.web?.uri ?? '', url: chunk.web?.uri ?? '' }))
        .filter((source) => /^https:\/\//i.test(source.url));
    return {
        content: parts.length > 0 ? { ...candidate!.content, role: 'model', parts } : null,
        finishReason: typeof candidate?.finishReason === 'string' ? candidate.finishReason : null,
        blockReason: typeof body?.promptFeedback?.blockReason === 'string' ? body.promptFeedback.blockReason : null,
        sources,
    };
}

interface GeminiErrorBody {
    message: string;
    status: string;
    reason: string;
    /** google.rpc.RetryInfo, in whole seconds. */
    retryAfterSeconds: number | null;
    /** google.rpc.QuotaFailure about a per-day quota. */
    daily: boolean;
}
/**
 * Google's error envelope: { error: { code, status, message, details: [...] } }
 * where details may carry a google.rpc.ErrorInfo with a machine-readable reason.
 * Everything is optional and the body may not be JSON at all.
 */
async function readError(response: Response): Promise<GeminiErrorBody> {
    try {
        const body = (await response.json()) as {
            error?: {
                message?: string;
                status?: string;
                details?: Array<{ reason?: string; retryDelay?: string; violations?: Array<{ quotaId?: string }> }>;
            };
        };
        const error = body?.error;
        const details = Array.isArray(error?.details) ? error.details : [];
        const info = details.find((d) => typeof d?.reason === 'string');
        const delay = Number.parseFloat(details.find((d) => typeof d?.retryDelay === 'string')?.retryDelay ?? '');
        return {
            message: typeof error?.message === 'string' ? error.message : '',
            status: typeof error?.status === 'string' ? error.status : '',
            reason: info?.reason ?? '',
            retryAfterSeconds: Number.isFinite(delay) && delay >= 0 ? Math.ceil(delay) : null,
            daily: details.some((d) => Array.isArray(d?.violations) && d.violations.some((v) => /perday/i.test(v?.quotaId ?? ''))),
        };
    } catch {
        return { message: '', status: '', reason: '', retryAfterSeconds: null, daily: false };
    }
}
