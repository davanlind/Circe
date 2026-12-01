// Circe Receipt Scanner: sending the receipt to Gemini and making sense of
// the answer. Structured output normally guarantees JSON, but a long receipt
// can still be cut off (finishReason MAX_TOKENS) or arrive wrapped in a code
// fence; the rows read up to that point are kept rather than lost.

import { AiError } from '../ai';
import { geminiGenerateText, type GeminiInlineFile, type GeminiSchemaRequest, type GeminiTextResult } from '../ai/gemini';
import type { ReceiptAi } from '../ai/receipt';
import { buildScannerPrompt, RECEIPT_RESPONSE_SCHEMA, sanitizeReceipt, type SanitizeContext, type SanitizedReceipt } from './schema';

/** Reading a long receipt photo takes longer than a text completion. */
export const SCANNER_TIMEOUT_MS = 90_000;

/**
 * The largest file sent. Gemini takes inline files up to a 20 MB request, and
 * base64 makes a file a third larger: 14 MB stays under it with the prompt.
 */
export const MAX_SCANNER_BYTES = 14 * 1024 * 1024;

export interface ParsedModelJson {
    value: unknown;
    /** True when the text had to be cut back and closed to parse. */
    repaired: boolean;
}

/**
 * JSON that was cut off, closed again at the last complete value: for a
 * receipt, the rows up to the last one Gemini finished. Null when nothing can
 * be saved.
 */
export function repairTruncatedJson(text: string): unknown | null {
    const start = text.indexOf('{');
    if (start === -1) return null;
    const body = text.slice(start);
    const stack: string[] = [];
    const cuts: Array<{ index: number; open: string[] }> = [];
    let inString = false;
    let escaped = false;
    for (let index = 0; index < body.length; index += 1) {
        const char = body[index];
        if (inString) {
            if (escaped) escaped = false;
            else if (char === '\\') escaped = true;
            else if (char === '"') inString = false;
            continue;
        }
        if (char === '"') inString = true;
        else if (char === '{' || char === '[') stack.push(char);
        else if (char === '}' || char === ']') {
            stack.pop();
            cuts.push({ index, open: [...stack] });
            if (stack.length === 0) break;
        }
    }
    // The latest cut first; a few tries are enough.
    for (const cut of cuts.reverse().slice(0, 64)) {
        const closers = [...cut.open].reverse().map((bracket) => (bracket === '{' ? '}' : ']')).join('');
        try {
            const value = JSON.parse(body.slice(0, cut.index + 1) + closers);
            if (value && typeof value === 'object' && !Array.isArray(value)) return value;
        } catch {
            // An earlier cut may close cleanly.
        }
    }
    return null;
}

/** The model's text as a JSON object, repaired when it was cut off. */
export function parseModelJson(text: string): ParsedModelJson {
    const withoutFences = text.replace(/```(?:json)?/gi, '').trim();
    const start = withoutFences.indexOf('{');
    const end = withoutFences.lastIndexOf('}');
    if (start !== -1 && end > start) {
        try {
            const value = JSON.parse(withoutFences.slice(start, end + 1));
            if (value && typeof value === 'object' && !Array.isArray(value)) return { value, repaired: false };
        } catch {
            // Cut off, or text after the object: try to repair below.
        }
    }
    const repaired = repairTruncatedJson(withoutFences);
    if (repaired !== null) return { value: repaired, repaired: true };
    throw new AiError('AI_INVALID_RESPONSE', 'Gemini did not answer with a receipt');
}

// ─── The call ────────────────────────────────────────────────────────────────

type ScannerModel = (
    file: GeminiInlineFile,
    request: GeminiSchemaRequest,
    ai: ReceiptAi,
) => Promise<Pick<GeminiTextResult, 'text' | 'finishReason'>>;

let modelForTests: ScannerModel | null = null;

/** Tests answer in Gemini's place with raw text; null restores the real call. */
export const setReceiptScannerModelForTests = (model: ScannerModel | null): void => {
    modelForTests = model;
};

/** Sends the receipt to Gemini and returns its checked, completed reading. */
export async function scanReceiptWithGemini(ai: ReceiptAi, file: GeminiInlineFile, context: SanitizeContext): Promise<SanitizedReceipt> {
    const request: GeminiSchemaRequest = {
        system: buildScannerPrompt(context.today),
        user: 'Read this receipt.',
        responseSchema: RECEIPT_RESPONSE_SCHEMA,
        timeoutMs: SCANNER_TIMEOUT_MS,
    };
    const answer = modelForTests
        ? await modelForTests(file, request, ai)
        : await geminiGenerateText(ai.settings, request, [file]);
    const { value, repaired } = parseModelJson(answer.text);
    const result = sanitizeReceipt(value, context);
    if (repaired || answer.finishReason === 'MAX_TOKENS') {
        result.warnings = [...new Set([...result.warnings, 'response_repaired' as const])];
    }
    return result;
}
