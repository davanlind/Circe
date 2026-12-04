// Which Gemini key and models Circe's own features use. GET /api/ai/gemini
// (routes/ai.ts), shown on the Settings AI assistant card. Types only.

/**
 * Where Circe's Gemini features take their key from: the server's
 * GEMINI_API_KEY first, else the Gemini key saved on the AI assistant card
 * (provider Google Gemini, assistant on), else none.
 */
export type GeminiKeySource = 'server' | 'saved' | 'none';

export interface GeminiStatus {
    keySource: GeminiKeySource;
    /** The models each feature asks, from the server's environment (never a key). */
    models: {
        castSpell: string;
        /** Empty when no fallback is set. */
        castSpellFallback: string;
        receiptScanner: string;
        beachSuggestions: string;
        briefingSummary: string;
    };
}
