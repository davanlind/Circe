import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Settings > AI assistant without a database: saving with the API key field
// left empty keeps the key already there (saved on the card, or the server's
// GEMINI_API_KEY), the key never leaves the server, the card's Model reaches
// Cast a Spell unless GEMINI_SPELL_MODEL decides, and reading or saving the
// settings is never caught by the outbound rate limit. PostgreSQL is a fake
// that keeps the one ai_settings row and records every statement.

const FAMILY = '11111111-1111-4111-8111-111111111111';
const SAVED_KEY = 'AIza-saved-key-for-tests-only';
const SERVER_KEY = 'AIza-server-key-for-tests-only';

interface Row {
    provider: string;
    base_url: string | null;
    encrypted_api_key: string | null;
    model: string;
    enabled: boolean;
}

const fakeDb = vi.hoisted(() => ({
    calls: [] as Array<{ text: string; params: unknown[] }>,
    role: 'parent' as 'parent' | 'enfant',
    row: null as Row | null,
    failSave: false,
}));

vi.mock('pg', () => {
    const answer = async (text: string, params: unknown[] = []) => {
        const sql = text.replace(/\s+/g, ' ').trim();
        fakeDb.calls.push({ text: sql, params });
        if (/FROM users WHERE id = \$1/.test(sql)) {
            return { rows: [{ role: fakeDb.role, is_owner: fakeDb.role === 'parent' }], rowCount: 1 };
        }
        if (/^INSERT INTO ai_settings/.test(sql)) {
            if (fakeDb.failSave) throw new Error('simulated database failure');
            // The upsert of routes/ai.ts: $7 says whether the key is replaced
            // (or cleared); otherwise the stored one stays.
            const [, provider, baseUrl, encrypted, model, enabled, replaceKey] = params as [string, string, string | null, string | null, string, boolean, boolean];
            fakeDb.row = {
                provider,
                base_url: baseUrl,
                model,
                enabled,
                encrypted_api_key: fakeDb.row && !replaceKey ? fakeDb.row.encrypted_api_key : encrypted,
            };
            return { rows: [{ ...fakeDb.row }], rowCount: 1 };
        }
        if (/FROM ai_settings/.test(sql)) {
            const row = fakeDb.row;
            if (!row) return { rows: [], rowCount: 0 };
            if (/provider = 'gemini' AND enabled = true/.test(sql) && !(row.provider === 'gemini' && row.enabled)) return { rows: [], rowCount: 0 };
            if (/encrypted_api_key IS NOT NULL/.test(sql) && !row.encrypted_api_key) return { rows: [], rowCount: 0 };
            return { rows: [{ ...row }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
    };
    class Pool {
        on() { return this; }
        async query(text: string, params?: unknown[]) { return answer(text, params); }
        async connect() { return { query: answer, release: () => undefined }; }
        async end() { /* nothing to close */ }
    }
    return { Pool, types: { setTypeParser: () => undefined }, default: { Pool } };
});

vi.mock('../src/middleware/auth', async (original) => ({
    ...(await original<typeof import('../src/middleware/auth')>()),
    authMiddleware: (req: any, _res: any, next: () => void) => {
        req.userId = FAMILY;
        req.actualUserId = FAMILY;
        return next();
    },
}));

// Google, for the connection test: records the key and model it was asked with.
const google = vi.hoisted(() => ({ calls: [] as Array<{ url: string; key: string | undefined }> }));
vi.mock('../src/lib/safeFetch', () => ({
    safeFetch: async (url: string, init: { headers: Record<string, string> }) => {
        google.calls.push({ url, key: init.headers['x-goog-api-key'] });
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
        });
    },
}));

import app from '../src/app';
import { AI_OUTBOUND_PATHS } from '../src/routes/ai';
import { decryptCredentials, encryptCredentials } from '../src/utils/crypto';

const save = (body: Record<string, unknown>) => request(app).put('/api/ai/settings').send(body);
const storedKey = () => (fakeDb.row?.encrypted_api_key ? decryptCredentials(fakeDb.row.encrypted_api_key).api_key : null);
const upsert = () => fakeDb.calls.find((call) => /^INSERT INTO ai_settings/.test(call.text));

const env = { ...process.env };

beforeEach(() => {
    fakeDb.calls.length = 0;
    fakeDb.role = 'parent';
    fakeDb.failSave = false;
    fakeDb.row = { provider: 'gemini', base_url: null, encrypted_api_key: encryptCredentials({ api_key: SAVED_KEY }), model: 'gemini-3.8-flash', enabled: false };
    google.calls.length = 0;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_SPELL_MODEL;
    delete process.env.GEMINI_SPELL_FALLBACK_MODEL;
    delete process.env.GEMINI_RECEIPT_MODEL;
    delete process.env.GEMINI_BEACH_MODEL;
    delete process.env.GEMINI_BRIEFING_MODEL;
});

afterEach(() => {
    process.env = { ...env };
});

// ─── Saving with the key field left empty ────────────────────────────────────

describe('PUT /api/ai/settings with the API key left empty', () => {
    it('keeps the key saved on the card and saves provider, model and enabled', async () => {
        for (const blank of [{ api_key: '' }, { api_key: '   ' }, {}]) {
            const response = await save({ provider: 'gemini', model: 'gemini-4-hydrogen', enabled: true, ...blank });
            expect(response.status).toBe(200);
            expect(response.body.data).toMatchObject({
                configured: true, enabled: true, provider: 'gemini', model: 'gemini-4-hydrogen', has_api_key: true, key_source: 'saved',
            });
            expect(storedKey()).toBe(SAVED_KEY);
        }
    });

    it('never writes an empty key: the statement keeps the stored one', async () => {
        await save({ provider: 'gemini', model: 'gemini-4-hydrogen', enabled: true, api_key: '' });
        const statement = upsert()!;
        expect(statement.text).toContain('encrypted_api_key = CASE WHEN $7 THEN EXCLUDED.encrypted_api_key ELSE ai_settings.encrypted_api_key END');
        expect(statement.params[3]).toBeNull();
        expect(statement.params[6]).toBe(false);
    });

    it('saves with no key on the card when the server has GEMINI_API_KEY, and says the server key is used', async () => {
        process.env.GEMINI_API_KEY = SERVER_KEY;
        fakeDb.row = null;
        const response = await save({ provider: 'gemini', model: 'gemini-4-hydrogen', enabled: true, api_key: '' });
        expect(response.status).toBe(200);
        expect(response.body.data).toMatchObject({ provider: 'gemini', model: 'gemini-4-hydrogen', has_api_key: false, key_source: 'server' });
        expect(fakeDb.row?.encrypted_api_key).toBeNull();
        expect(JSON.stringify(response.body)).not.toContain(SERVER_KEY);
    });

    it('keeps a saved key behind the server\'s GEMINI_API_KEY, which comes first', async () => {
        process.env.GEMINI_API_KEY = SERVER_KEY;
        const response = await save({ provider: 'gemini', model: 'gemini-4-hydrogen', enabled: true });
        expect(response.body.data).toMatchObject({ has_api_key: true, key_source: 'server' });
        expect(storedKey()).toBe(SAVED_KEY);
    });

    it('says when there is no key anywhere, and still saves', async () => {
        fakeDb.row = null;
        const response = await save({ provider: 'openai', base_url: '', model: 'gpt-4o-mini', enabled: true, api_key: '' });
        expect(response.status).toBe(200);
        expect(response.body.data).toMatchObject({ provider: 'openai', has_api_key: false, key_source: 'none' });
    });

    it('replaces the key only when one is typed, and clears it only on null', async () => {
        const replaced = await save({ provider: 'gemini', model: 'gemini-4-hydrogen', enabled: true, api_key: '  AIza-new-key-for-tests  ' });
        expect(storedKey()).toBe('AIza-new-key-for-tests');
        expect(JSON.stringify(replaced.body)).not.toContain('AIza-new-key-for-tests');
        expect(upsert()!.params[6]).toBe(true);

        const cleared = await save({ provider: 'gemini', model: 'gemini-4-hydrogen', enabled: true, api_key: null });
        expect(cleared.body.data).toMatchObject({ has_api_key: false, key_source: 'none' });
        expect(fakeDb.row?.encrypted_api_key).toBeNull();
    });
});

// ─── Refusals: never silent ──────────────────────────────────────────────────

describe('PUT /api/ai/settings refusals', () => {
    it('answers a code the card has words for', async () => {
        const noModel = await save({ provider: 'gemini', model: '  ', enabled: true });
        expect([noModel.status, noModel.body.error]).toEqual([400, 'AI_MODEL_REQUIRED']);
        const noProvider = await save({ provider: 'skynet', model: 'x' });
        expect([noProvider.status, noProvider.body.error]).toEqual([400, 'AI_PROVIDER_INVALID']);
        expect(upsert()).toBeUndefined();
        expect(storedKey()).toBe(SAVED_KEY);
    });

    it('says the save failed when the database does', async () => {
        fakeDb.failSave = true;
        const response = await save({ provider: 'gemini', model: 'gemini-4-hydrogen', enabled: true });
        expect([response.status, response.body.success, response.body.error]).toEqual([500, false, 'AI_SETTINGS_SAVE_FAILED']);
    });

    it('is for parents only', async () => {
        fakeDb.role = 'enfant';
        const response = await save({ provider: 'gemini', model: 'gemini-4-hydrogen', enabled: true });
        expect(response.status).toBe(403);
        expect(upsert()).toBeUndefined();
    });
});

// ─── Reading ─────────────────────────────────────────────────────────────────

describe('GET /api/ai/settings', () => {
    it('says a key is kept and which one is used, never the key', async () => {
        process.env.GEMINI_API_KEY = SERVER_KEY;
        const response = await request(app).get('/api/ai/settings');
        expect(response.body.data).toMatchObject({ provider: 'gemini', has_api_key: true, key_source: 'server' });
        expect(JSON.stringify(response.body)).not.toMatch(new RegExp(`${SAVED_KEY}|${SERVER_KEY}|encrypted`));
    });
});

// ─── The key and model the assistant really uses ─────────────────────────────

describe('the connection test with the key field left empty', () => {
    it('uses the key saved on the card', async () => {
        const response = await request(app).post('/api/ai/test').send({ provider: 'gemini', model: 'gemini-4-hydrogen' });
        expect(response.status).toBe(200);
        expect(google.calls).toEqual([{ url: expect.stringContaining('/models/gemini-4-hydrogen:generateContent'), key: SAVED_KEY }]);
    });

    it('uses the server\'s GEMINI_API_KEY first for Gemini, as Circe\'s spells do', async () => {
        process.env.GEMINI_API_KEY = SERVER_KEY;
        await request(app).post('/api/ai/test').send({ provider: 'gemini', model: 'gemini-4-hydrogen' });
        expect(google.calls[0].key).toBe(SERVER_KEY);
    });

    it('tests a typed key before it is saved', async () => {
        process.env.GEMINI_API_KEY = SERVER_KEY;
        await request(app).post('/api/ai/test').send({ provider: 'gemini', model: 'gemini-4-hydrogen', api_key: 'AIza-typed' });
        expect(google.calls[0].key).toBe('AIza-typed');
    });
});

describe('GET /api/ai/gemini: which model, and which .env variable decides', () => {
    const status = async () => (await request(app).get('/api/ai/gemini')).body.data;

    it('gives Cast a Spell the Assistant model saved on the card (Gemini, assistant on)', async () => {
        await save({ provider: 'gemini', model: 'gemini-card-model', enabled: true });
        const data = await status();
        expect(data.models.castSpell).toBe('gemini-card-model');
        expect(data.origins.castSpell).toEqual({ source: 'assistant', envVar: 'GEMINI_SPELL_MODEL' });
    });

    it('names GEMINI_SPELL_MODEL when the server\'s .env overrides the card', async () => {
        process.env.GEMINI_SPELL_MODEL = 'gemini-env-model';
        await save({ provider: 'gemini', model: 'gemini-card-model', enabled: true });
        const data = await status();
        expect(data.models.castSpell).toBe('gemini-env-model');
        expect(data.origins.castSpell).toEqual({ source: 'env', envVar: 'GEMINI_SPELL_MODEL' });
    });

    it('keeps Circe\'s default while the assistant is off or not on Gemini', async () => {
        await save({ provider: 'gemini', model: 'gemini-card-model', enabled: false });
        expect((await status()).origins.castSpell.source).toBe('default');
        await save({ provider: 'ollama', model: 'llama3.1', enabled: true });
        const data = await status();
        expect(data.models.castSpell).toBe('gemini-4-hydrogen');
        expect(data.origins.castSpell.source).toBe('default');
    });

    it('names the exact variable behind each of the other models', async () => {
        let data = await status();
        expect(data.origins).toMatchObject({
            receiptScanner: { source: 'default', envVar: 'GEMINI_RECEIPT_MODEL' },
            beachSuggestions: { source: 'default', envVar: 'GEMINI_BEACH_MODEL' },
            briefingSummary: { source: 'default', envVar: 'GEMINI_BRIEFING_MODEL' },
        });
        process.env.GEMINI_RECEIPT_MODEL = 'gemini-receipts';
        process.env.GEMINI_BRIEFING_MODEL = 'gemini-briefing';
        data = await status();
        expect(data.models).toMatchObject({ receiptScanner: 'gemini-receipts', beachSuggestions: 'gemini-receipts', briefingSummary: 'gemini-briefing' });
        expect(data.origins).toMatchObject({
            receiptScanner: { source: 'env', envVar: 'GEMINI_RECEIPT_MODEL' },
            // The beach model falls back on the receipt model: that variable decides.
            beachSuggestions: { source: 'env', envVar: 'GEMINI_RECEIPT_MODEL' },
            briefingSummary: { source: 'env', envVar: 'GEMINI_BRIEFING_MODEL' },
        });
        expect(JSON.stringify(data)).not.toContain(SAVED_KEY);
    });
});

// ─── The outbound rate limit ─────────────────────────────────────────────────

describe('the outbound rate limit', () => {
    it('covers only the AI routes that ask a provider', () => {
        expect([...AI_OUTBOUND_PATHS].sort()).toEqual(['/parse', '/refine-recipe', '/suggest-meals', '/test']);
    });

    // Last in the file: it uses up this address's outbound allowance (30 in
    // 15 minutes, a few of them already spent by the connection tests above).
    it('never locks the card out of reading or saving its settings', async () => {
        const tested: number[] = [];
        for (let i = 0; i < 31; i += 1) tested.push((await request(app).post('/api/ai/test').send({ provider: 'gemini', model: 'gemini-4-hydrogen' })).status);
        expect(tested.at(-1)).toBe(429);

        // Over the limit, the card still opens and saves, as often as it likes.
        for (let i = 0; i < 40; i += 1) {
            expect((await request(app).get('/api/ai/settings')).status).toBe(200);
            expect((await request(app).get('/api/ai/gemini')).status).toBe(200);
        }
        const saved = await save({ provider: 'gemini', model: 'gemini-4-hydrogen', enabled: true, api_key: '' });
        expect(saved.status).toBe(200);
        expect(storedKey()).toBe(SAVED_KEY);
        expect((await request(app).post('/api/ai/test').send({ provider: 'gemini', model: 'gemini-4-hydrogen' })).status).toBe(429);
    });
});
