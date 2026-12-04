// Which Gemini key and models Circe's own features use. GET /api/ai/gemini
// (routes/ai.ts), shown on the Settings AI assistant card. Types only.

/**
 * Where Circe's Gemini features take their key from: the server's
 * GEMINI_API_KEY first, else the Gemini key saved on the AI assistant card
 * (provider Google Gemini, assistant on), else none.
 */
export type GeminiKeySource = 'server' | 'saved' | 'none';

/**
 * Where a feature's model comes from: a variable of the server's .env, the
 * Assistant model saved on the AI assistant card (Cast a Spell only, with
 * Google Gemini as the provider and the assistant on), or Circe's default.
 */
export type GeminiModelSource = 'env' | 'assistant' | 'default';

export interface GeminiModelOrigin {
    source: GeminiModelSource;
    /** The .env variable that set the model (source 'env'), else the one that would. */
    envVar: string;
}

export type GeminiFeature = 'castSpell' | 'receiptScanner' | 'beachSuggestions' | 'briefingSummary';

export interface GeminiStatus {
    keySource: GeminiKeySource;
    /** The models each feature asks (never a key). */
    models: {
        castSpell: string;
        /** Empty when no fallback is set. */
        castSpellFallback: string;
        receiptScanner: string;
        beachSuggestions: string;
        briefingSummary: string;
    };
    /** Where each model comes from. Absent from servers before 2026-12-04. */
    origins?: Record<GeminiFeature, GeminiModelOrigin>;
}
