import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Circe Receipt Scanner, without a database: the schema sent to Gemini, the
// checks on what comes back (well formed, partial or malformed), the totals
// reconciliation, the pantry matching, and the commit transaction (run
// through the real withTransaction over a fake PostgreSQL client, so BEGIN,
// COMMIT and ROLLBACK are the real ones).

// ─── A fake PostgreSQL client for withTransaction ────────────────────────────

const fakeDb = vi.hoisted(() => ({
    calls: [] as Array<{ text: string; params?: unknown[] }>,
    lockedRows: [] as Array<Record<string, unknown>>,
    failOn: null as RegExp | null,
    released: 0,
}));

vi.mock('pg', () => {
    const answer = async (text: string, params?: unknown[]) => {
        fakeDb.calls.push({ text, params });
        if (fakeDb.failOn && fakeDb.failOn.test(text)) throw new Error('simulated database failure');
        if (/FOR UPDATE/.test(text)) {
            const ids = (params?.[1] ?? []) as string[];
            return { rows: fakeDb.lockedRows.filter((row) => ids.includes(row.id as string)), rowCount: 0 };
        }
        if (/INSERT INTO pantry_items/.test(text)) return { rows: [{ id: `new-${fakeDb.calls.length}` }], rowCount: 1 };
        if (/UPDATE shopping_items/.test(text)) return { rows: ((params?.[1] ?? []) as string[]).map((id) => ({ id })), rowCount: 1 };
        if (/INSERT INTO budget_entries/.test(text)) return { rows: [{ id: 'expense-1' }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
    };
    class Pool {
        on() { return this; }
        async query(text: string, params?: unknown[]) { return answer(text, params); }
        async connect() {
            return {
                query: (text: string, params?: unknown[]) => answer(text, params),
                release: () => { fakeDb.released += 1; },
            };
        }
        async end() { /* nothing to close */ }
    }
    return { Pool, types: { setTypeParser: () => undefined }, default: { Pool } };
});

// ─── A fake Google endpoint for the Gemini client ───────────────────────────

const google = vi.hoisted(() => ({
    calls: [] as Array<{ url: string; init: { headers: Record<string, string>; body: string } }>,
    reply: () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
}));

vi.mock('../src/lib/safeFetch', () => ({
    safeFetch: async (url: string, init: { headers: Record<string, string>; body: string }) => {
        google.calls.push({ url, init });
        return google.reply();
    },
}));

import { withTransaction } from '../src/db';
import { geminiCompleteWithFiles, geminiGenerateText } from '../src/services/ai/gemini';
import { AiError } from '../src/services/ai';
import { RECEIPT_CATEGORIES } from '../src/services/ai/receipt';
import {
    buildScannerPrompt,
    GeminiReceiptItemSchema,
    MAX_SCANNED_ITEMS,
    readReceiptDate,
    RECEIPT_RESPONSE_SCHEMA,
    sanitizeItem,
    sanitizeReceipt,
} from '../src/services/receiptScanner/schema';
import { parseModelJson, repairTruncatedJson, scanReceiptWithGemini, setReceiptScannerModelForTests } from '../src/services/receiptScanner/read';
import { reconcileReceipt } from '../src/services/receiptScanner/reconcile';
import { attachPantryMatches, pantryMatchesFor, suggestRowAction, type PantryRowLite } from '../src/services/receiptScanner/pantryMatch';
import { convertQuantity, measureOf, toReceiptUnit } from '../src/services/receiptScanner/units';
import {
    CommitConflictError,
    commitStagedReceipt,
    parseCommitRequest,
    planPantryOperations,
    type ParsedCommitRequest,
} from '../src/services/receiptScanner/commit';

const TODAY = '2026-12-02';
const CONTEXT = { today: TODAY, currency: 'AUD' };

const item = (overrides: Record<string, unknown> = {}) => ({
    rawName: 'WW FC MILK 2L',
    normalizedName: 'Full Cream Milk 2 L',
    quantity: 1,
    unit: 'each',
    unitPrice: 3.1,
    lineTotal: 3.1,
    category: 'dairy_eggs',
    estimatedShelfLifeDays: 8,
    storage: 'fridge',
    isPantryItem: true,
    confidence: 'high',
    ...overrides,
});

const GOOD_RECEIPT = {
    merchant: 'Woolworths Carindale',
    purchaseDate: '2026-11-28',
    currency: 'AUD',
    total: 13.7,
    items: [
        item(),
        item({ rawName: 'BANANA CAVENDISH', normalizedName: 'Cavendish Bananas', quantity: 0.856, unit: 'kg', unitPrice: 3.9, lineTotal: 3.34, category: 'produce', estimatedShelfLifeDays: 5, storage: 'cupboard' }),
        item({ rawName: 'MORNING FRESH 900ML', normalizedName: 'Morning Fresh Dishwashing Liquid 900 ml', unitPrice: 8.3, lineTotal: 8.3, category: 'household', estimatedShelfLifeDays: null, storage: 'cupboard', isPantryItem: false }),
        item({ rawName: 'PRICE REDUCED', normalizedName: 'Price reduced', unitPrice: -1.2, lineTotal: -1.2, category: 'other', estimatedShelfLifeDays: null, storage: 'cupboard', isPantryItem: false }),
        item({ rawName: 'REUSABLE BAG', normalizedName: 'Bag fee', unitPrice: 0.15, lineTotal: 0.15, category: 'other', estimatedShelfLifeDays: null, storage: 'cupboard', isPantryItem: false }),
    ],
};

// ─── The schema sent to Gemini ───────────────────────────────────────────────

describe('the responseSchema', () => {
    const properties = RECEIPT_RESPONSE_SCHEMA.properties as Record<string, Record<string, unknown>>;
    const itemSchema = (properties.items.items) as { properties: Record<string, Record<string, unknown>>; required: string[]; propertyOrdering: string[]; type: string };

    it('asks for every field of the spec, in Gemini\'s OpenAPI dialect', () => {
        expect(RECEIPT_RESPONSE_SCHEMA.type).toBe('OBJECT');
        expect(RECEIPT_RESPONSE_SCHEMA.required).toEqual(['merchant', 'purchaseDate', 'currency', 'total', 'items']);
        expect(itemSchema.type).toBe('OBJECT');
        expect(itemSchema.required).toEqual([
            'rawName', 'normalizedName', 'quantity', 'unit', 'unitPrice', 'lineTotal', 'category',
            'estimatedShelfLifeDays', 'storage', 'isPantryItem', 'confidence',
        ]);
        expect(itemSchema.propertyOrdering).toEqual(itemSchema.required);
        for (const field of ['merchant', 'purchaseDate', 'currency', 'total']) expect(properties[field].nullable).toBe(true);
        for (const field of ['unitPrice', 'lineTotal', 'estimatedShelfLifeDays']) expect(itemSchema.properties[field].nullable).toBe(true);
        expect(itemSchema.properties.estimatedShelfLifeDays.type).toBe('INTEGER');
        expect(itemSchema.properties.isPantryItem.type).toBe('BOOLEAN');
        expect(itemSchema.properties.confidence.enum).toEqual(['high', 'medium', 'low']);
        expect(itemSchema.properties.unit.enum).toEqual(['each', 'g', 'kg', 'ml', 'L']);
        // The pantry's categories, exactly.
        expect(itemSchema.properties.category.enum).toEqual([...RECEIPT_CATEGORIES]);
        // Only Gemini's own schema keywords (JSON Schema's would be refused by responseSchema).
        expect(JSON.stringify(RECEIPT_RESPONSE_SCHEMA)).not.toMatch(/additionalProperties|"\$schema"|"type":"(object|string|number|array)"/);
    });

    it('is the same contract as the Zod validator', () => {
        expect(Object.keys(GeminiReceiptItemSchema.shape).sort()).toEqual(Object.keys(itemSchema.properties).sort());
    });

    it('is not repeated in the prompt', () => {
        const prompt = buildScannerPrompt(TODAY);
        expect(prompt).toContain(TODAY);
        for (const word of ['normalizedName', 'estimatedShelfLifeDays', 'isPantryItem', 'lineTotal', 'pantry_staple', 'meat_seafood', 'responseSchema', '"high"']) {
            expect(prompt).not.toContain(word);
        }
    });
});

// ─── Checking what Gemini answered ───────────────────────────────────────────

describe('a well-formed answer', () => {
    it('becomes a staged receipt with ids, expiry dates and AUD', () => {
        const { receipt, warnings } = sanitizeReceipt(GOOD_RECEIPT, CONTEXT);
        expect(warnings).toEqual([]);
        expect(receipt).toMatchObject({ merchant: 'Woolworths Carindale', purchaseDate: '2026-11-28', purchaseDateRead: true, currency: 'AUD', total: 13.7 });
        expect(receipt.items.map((row) => [row.id, row.normalizedName, row.isPantryItem, row.suggestedExpiry])).toEqual([
            ['i1', 'Full Cream Milk 2 L', true, '2026-12-06'],
            ['i2', 'Cavendish Bananas', true, '2026-12-03'],
            ['i3', 'Morning Fresh Dishwashing Liquid 900 ml', false, null],
            ['i4', 'Price reduced', false, null],
            ['i5', 'Bag fee', false, null],
        ]);
        expect(receipt.items[1]).toMatchObject({ quantity: 0.856, unit: 'kg', location: 'cupboard', confidence: 'high', flags: [] });
        expect(receipt.items[3].lineTotal).toBe(-1.2);
    });
});

describe('a partial or malformed answer', () => {
    it('survives something that is not a receipt object at all', () => {
        for (const raw of [null, 'receipt', 42, [], { items: 'many' }]) {
            const { receipt, warnings } = sanitizeReceipt(raw, CONTEXT);
            expect(receipt.items).toEqual([]);
            expect(receipt.total).toBeNull();
            expect(receipt.purchaseDate).toBe(TODAY);
            expect(warnings).toEqual(expect.arrayContaining(['date_unreadable', 'total_unreadable']));
        }
    });

    it('keeps the good rows and drops the ones that are not rows', () => {
        const { receipt, warnings } = sanitizeReceipt({ ...GOOD_RECEIPT, items: [item(), 'TOTAL 13.70', null, [1, 2], {}, item({ normalizedName: 'Bread' })] }, CONTEXT);
        expect(receipt.items.map((row) => [row.id, row.normalizedName])).toEqual([['i1', 'Full Cream Milk 2 L'], ['i2', 'Bread']]);
        expect(warnings).toContain('items_dropped');
    });

    it('fills what is missing and flags it for review', () => {
        const row = sanitizeItem({ rawName: 'MYSTERY ITEM' }, 0, TODAY)!;
        expect(row).toMatchObject({
            normalizedName: 'MYSTERY ITEM',
            quantity: 1,
            unit: 'each',
            lineTotal: null,
            category: 'other',
            isPantryItem: false,
            confidence: 'medium',
        });
        expect(row.flags).toEqual(expect.arrayContaining(['name_from_raw', 'quantity_assumed', 'price_missing', 'category_assumed']));
    });

    it('understands amounts, booleans and enums written as text, and strips unknown fields', () => {
        const row = sanitizeItem(item({ quantity: '2', unitPrice: '$1.50', lineTotal: '3,00', category: 'Dairy Eggs', isPantryItem: 'true', confidence: 'HIGH', unit: 'EA', secret: 'x' }), 0, TODAY)!;
        expect(row).toMatchObject({ quantity: 2, unit: 'each', unitPrice: 1.5, lineTotal: 3, category: 'dairy_eggs', isPantryItem: true, confidence: 'high', flags: [] });
        expect(row).not.toHaveProperty('secret');
        expect(sanitizeItem(item({ lineTotal: '1.20-', unitPrice: null }), 0, TODAY)!.lineTotal).toBe(-1.2);
    });

    it('never puts a discount in the pantry, even when the model says so', () => {
        const row = sanitizeItem(item({ normalizedName: 'Saving', lineTotal: -2, unitPrice: -2, isPantryItem: true }), 0, TODAY)!;
        expect(row.isPantryItem).toBe(false);
        expect(row.suggestedExpiry).toBeNull();
    });

    it('flags rows whose quantity × unit price is not the line total, and lowers their confidence', () => {
        const row = sanitizeItem(item({ quantity: 2, unitPrice: 3.1, lineTotal: 3.1 }), 0, TODAY)!;
        expect(row.flags).toContain('line_math');
        expect(row.confidence).toBe('medium');
        // Rounding is not a mismatch: 0.856 kg × $3.90 = $3.3384.
        expect(sanitizeItem(item({ quantity: 0.856, unit: 'kg', unitPrice: 3.9, lineTotal: 3.34 }), 0, TODAY)!.flags).toEqual([]);
        // A low confidence stays low.
        expect(sanitizeItem(item({ quantity: 2, confidence: 'low' }), 0, TODAY)!.confidence).toBe('low');
    });

    it('works out a missing line total from the unit price, and a missing unit price from the total', () => {
        const computed = sanitizeItem(item({ quantity: 3, unitPrice: 1.25, lineTotal: null }), 0, TODAY)!;
        expect(computed).toMatchObject({ lineTotal: 3.75, flags: ['price_computed'] });
        expect(sanitizeItem(item({ quantity: 4, unitPrice: null, lineTotal: 10 }), 0, TODAY)!.unitPrice).toBe(2.5);
    });

    it('uses the category\'s shelf life and place when the model gives none', () => {
        const row = sanitizeItem(item({ estimatedShelfLifeDays: null, storage: 'garage', category: 'frozen' }), 0, '2026-12-01')!;
        expect(row).toMatchObject({ estimatedShelfLifeDays: 120, location: 'freezer', suggestedExpiry: '2027-03-31' });
        expect(row.flags).toContain('shelf_life_assumed');
    });

    it('reads day-first dates, and refuses impossible, future or ancient ones', () => {
        expect(readReceiptDate('28/11/26')).toBe('2026-11-28');
        expect(readReceiptDate('3.11.2026')).toBe('2026-11-03');
        expect(readReceiptDate('2026-02-30')).toBeNull();
        expect(readReceiptDate('yesterday')).toBeNull();
        const at = (purchaseDate: string) => sanitizeReceipt({ ...GOOD_RECEIPT, purchaseDate }, CONTEXT).receipt;
        expect(at('28/11/2026')).toMatchObject({ purchaseDate: '2026-11-28', purchaseDateRead: true });
        expect(at('2027-01-15')).toMatchObject({ purchaseDate: TODAY, purchaseDateRead: false });
        expect(at('2019-01-15')).toMatchObject({ purchaseDate: TODAY, purchaseDateRead: false });
    });

    it('defaults the currency to the household\'s, and says so when the receipt shows an odd one', () => {
        expect(sanitizeReceipt({ ...GOOD_RECEIPT, currency: null }, CONTEXT).receipt.currency).toBe('AUD');
        expect(sanitizeReceipt({ ...GOOD_RECEIPT, currency: '$' }, { today: TODAY, currency: 'NZD' }).receipt.currency).toBe('NZD');
        expect(sanitizeReceipt({ ...GOOD_RECEIPT, currency: 'nzd' }, CONTEXT).receipt.currency).toBe('NZD');
        const odd = sanitizeReceipt({ ...GOOD_RECEIPT, currency: 'dollarydoos' }, CONTEXT);
        expect(odd.receipt.currency).toBe('AUD');
        expect(odd.warnings).toContain('currency_assumed');
    });

    it('caps the number of rows', () => {
        const many = Array.from({ length: MAX_SCANNED_ITEMS + 5 }, () => item());
        const { receipt, warnings } = sanitizeReceipt({ ...GOOD_RECEIPT, items: many }, CONTEXT);
        expect(receipt.items).toHaveLength(MAX_SCANNED_ITEMS);
        expect(warnings).toContain('items_truncated');
    });

    it('refuses a negative or absurd total', () => {
        expect(sanitizeReceipt({ ...GOOD_RECEIPT, total: -5 }, CONTEXT).receipt.total).toBeNull();
        expect(sanitizeReceipt({ ...GOOD_RECEIPT, total: 1e9 }, CONTEXT).receipt.total).toBeNull();
        expect(sanitizeReceipt({ ...GOOD_RECEIPT, total: 'TOTAL $13.70' }, CONTEXT).receipt.total).toBe(13.7);
    });
});

describe('the JSON text Gemini sends', () => {
    it('is read through a code fence', () => {
        expect(parseModelJson('```json\n{"total": 1}\n```')).toEqual({ value: { total: 1 }, repaired: false });
    });

    it('keeps every complete row of an answer that was cut off', () => {
        const full = JSON.stringify(GOOD_RECEIPT);
        const cut = full.slice(0, full.indexOf('"Cavendish Bananas"') + 30);
        const { value, repaired } = parseModelJson(cut);
        expect(repaired).toBe(true);
        const { receipt } = sanitizeReceipt(value, CONTEXT);
        expect(receipt.merchant).toBe('Woolworths Carindale');
        expect(receipt.items.map((row) => row.normalizedName)).toEqual(['Full Cream Milk 2 L']);
    });

    it('does not mistake brackets inside names for structure', () => {
        const text = '{"merchant": "Aldi {Mt Gravatt}", "items": [{"rawName": "BAG ]["}, {"rawName": "MIL';
        expect(repairTruncatedJson(text)).toEqual({ merchant: 'Aldi {Mt Gravatt}', items: [{ rawName: 'BAG ][' }] });
    });

    it('is refused when nothing can be saved', () => {
        for (const text of ['I cannot read this image.', '[1, 2, 3]', '{"merch']) {
            expect(() => parseModelJson(text)).toThrow(AiError);
        }
    });
});

describe('the Gemini client', () => {
    const settings = { provider: 'gemini' as const, base_url: null, api_key: 'test-only-key', model: 'gemini-test' };
    const photo = { mimeType: 'image/jpeg', data: Buffer.from('photo') };
    const answer = (text: string, finishReason = 'STOP') => () => new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, finishReason }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
    );
    beforeEach(() => { google.calls.length = 0; });

    it('asks for JSON with responseMimeType and an explicit responseSchema, the photo first', async () => {
        google.reply = answer('{"total": 1', 'MAX_TOKENS');
        const result = await geminiGenerateText(settings, { system: 'rules', user: 'Read this receipt.', responseSchema: RECEIPT_RESPONSE_SCHEMA }, [photo]);
        expect(result).toEqual({ text: '{"total": 1', finishReason: 'MAX_TOKENS', usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 } });
        const sent = JSON.parse(google.calls[0].init.body);
        expect(google.calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
        expect(google.calls[0].init.headers['x-goog-api-key']).toBe('test-only-key');
        expect(sent.generationConfig).toEqual({ responseMimeType: 'application/json', responseSchema: RECEIPT_RESPONSE_SCHEMA });
        expect(sent.system_instruction).toEqual({ parts: [{ text: 'rules' }] });
        expect(sent.contents[0].parts).toEqual([
            { inline_data: { mime_type: 'image/jpeg', data: Buffer.from('photo').toString('base64') } },
            { text: 'Read this receipt.' },
        ]);
        // The key travels in the header only.
        expect(google.calls[0].url).not.toContain('test-only-key');
    });

    it('still sends responseJsonSchema for the earlier receipt flow and parses its JSON', async () => {
        google.reply = answer('```json\n{"items": []}\n```');
        const result = await geminiCompleteWithFiles(settings, { system: 's', user: 'u', jsonSchema: { type: 'object' } }, [photo]);
        expect(result.data).toEqual({ items: [] });
        expect(JSON.parse(google.calls[0].init.body).generationConfig).toEqual({ responseMimeType: 'application/json', responseJsonSchema: { type: 'object' } });
    });

    it('says a refused key is a refused key, and an empty answer is invalid', async () => {
        google.reply = () => new Response(JSON.stringify({ error: { message: 'API key not valid', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }), { status: 400, headers: { 'content-type': 'application/json' } });
        await expect(geminiGenerateText(settings, { system: 's', user: 'u', responseSchema: {} })).rejects.toMatchObject({ code: 'AI_UNAUTHORIZED' });
        google.reply = answer('');
        await expect(geminiGenerateText(settings, { system: 's', user: 'u', responseSchema: {} })).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });
    });
});

describe('scanning through Gemini', () => {
    const ai = { settings: { provider: 'gemini' as const, base_url: null, api_key: 'test-only-key', model: 'gemini-test' }, keySource: 'env' as const };
    const file = { mimeType: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) };
    afterEach(() => setReceiptScannerModelForTests(null));

    it('sends the responseSchema and the reading rules, and checks the answer', async () => {
        let seen: { schema: unknown; system: string; mime: string } | null = null;
        setReceiptScannerModelForTests(async (sent, request) => {
            seen = { schema: request.responseSchema, system: request.system, mime: sent.mimeType };
            return { text: JSON.stringify(GOOD_RECEIPT), finishReason: 'STOP' };
        });
        const { receipt, warnings } = await scanReceiptWithGemini(ai, file, CONTEXT);
        expect(seen).toEqual({ schema: RECEIPT_RESPONSE_SCHEMA, system: buildScannerPrompt(TODAY), mime: 'image/jpeg' });
        expect(receipt.items).toHaveLength(5);
        expect(warnings).toEqual([]);
    });

    it('says when the answer was cut off', async () => {
        const full = JSON.stringify(GOOD_RECEIPT);
        setReceiptScannerModelForTests(async () => ({ text: full.slice(0, full.indexOf('PRICE REDUCED')), finishReason: 'MAX_TOKENS' }));
        const { receipt, warnings } = await scanReceiptWithGemini(ai, file, CONTEXT);
        expect(receipt.items.map((row) => row.id)).toEqual(['i1', 'i2', 'i3']);
        expect(warnings).toContain('response_repaired');
    });

    it('fails cleanly on an answer that is not JSON', async () => {
        setReceiptScannerModelForTests(async () => ({ text: 'Sorry, I cannot help with that.', finishReason: 'SAFETY' }));
        await expect(scanReceiptWithGemini(ai, file, CONTEXT)).rejects.toMatchObject({ code: 'AI_INVALID_RESPONSE' });
    });
});

// ─── Reconciliation ──────────────────────────────────────────────────────────

describe('reconciling the rows with the total', () => {
    const rows = (...totals: Array<number | null>) => totals.map((lineTotal, index) => ({ id: `i${index + 1}`, lineTotal }));

    it('balances within cash rounding, discounts included', () => {
        const { receipt } = sanitizeReceipt(GOOD_RECEIPT, CONTEXT);
        // 3.10 + 3.34 + 8.30 - 1.20 + 0.15 = 13.69, the till rounded to 13.70.
        expect(reconcileReceipt(receipt.items, receipt.total)).toMatchObject({
            status: 'balanced', linesTotal: 13.69, difference: 0.01, tolerance: 0.14, pricedLines: 5, unpricedLines: 0, suspectItemIds: [],
        });
    });

    it('flags a mismatch, and the row read twice that explains it', () => {
        expect(reconcileReceipt(rows(3.1, 5, 5, 2.4), 10.5)).toMatchObject({
            status: 'mismatch', linesTotal: 15.5, difference: -5, suspectItemIds: ['i2', 'i3'],
        });
    });

    it('suspects a discount read as a charge', () => {
        // $10 less a $1.50 saving is $8.50; read as +1.50 the rows are $3 over.
        expect(reconcileReceipt(rows(10, 1.5), 8.5)).toMatchObject({ status: 'mismatch', difference: -3, suspectItemIds: ['i2'] });
        // A gap no single row explains names no row.
        expect(reconcileReceipt(rows(10, 2), 6)).toMatchObject({ status: 'mismatch', difference: -6, suspectItemIds: [] });
    });

    it('says incomplete when some rows have no amount', () => {
        expect(reconcileReceipt(rows(3, null, 4), 9.5)).toMatchObject({ status: 'incomplete', linesTotal: 7, difference: 2.5, unpricedLines: 1, suspectItemIds: ['i2'] });
    });

    it('cannot reconcile without a total', () => {
        expect(reconcileReceipt(rows(3, 4), null)).toMatchObject({ status: 'no_total', linesTotal: 7, difference: null, suspectItemIds: [] });
    });

    it('allows 1 % on a big shop', () => {
        expect(reconcileReceipt(rows(150, 149.2), 300).status).toBe('balanced');
        expect(reconcileReceipt(rows(150, 145), 300).status).toBe('mismatch');
    });
});

// ─── Matching the pantry ─────────────────────────────────────────────────────

const pantryRow = (overrides: Partial<PantryRowLite> = {}): PantryRowLite => ({
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Milk',
    quantity: '1.00',
    unit: null,
    location: 'fridge',
    expires_on: null,
    ...overrides,
});

describe('matching scanned products to the pantry', () => {
    const scanned = (overrides: Record<string, unknown> = {}) => ({ rawName: 'WW FC MILK 2L', normalizedName: 'Full Cream Milk 2 L', unit: 'each' as const, location: 'fridge' as const, ...overrides });

    it('is case-insensitive and forgives brands, sizes and plurals', () => {
        expect(pantryMatchesFor(scanned(), [pantryRow({ name: 'MILK' })])[0]).toMatchObject({ name: 'MILK', unitCompatible: true });
        expect(pantryMatchesFor(scanned({ normalizedName: 'Cavendish Bananas', rawName: 'BANANA CAVENDISH', unit: 'kg' }), [pantryRow({ name: 'banana', unit: 'kg', location: 'cupboard' })])).toHaveLength(1);
        expect(pantryMatchesFor(scanned({ normalizedName: 'Basmati Rice 1 kg', rawName: 'SUNRICE BASMATI 1KG' }), [pantryRow({ name: 'Basmati rice' })])[0].score).toBe(1);
    });

    it('does not take one product for another', () => {
        expect(pantryMatchesFor(scanned(), [pantryRow({ name: 'Milk Chocolate' }), pantryRow({ name: 'Cheddar Cheese' })])).toEqual([]);
    });

    it('ranks the closest first, the same place breaking ties, and keeps three at most', () => {
        const rows = [
            pantryRow({ id: 'a', name: 'Milk', location: 'cupboard' }),
            pantryRow({ id: 'b', name: 'Milk', location: 'fridge' }),
            pantryRow({ id: 'c', name: 'Full Cream Milk' }),
            pantryRow({ id: 'd', name: 'Milk 2L' }),
        ];
        const matches = pantryMatchesFor(scanned(), rows);
        expect(matches).toHaveLength(3);
        expect(matches[0].pantryItemId).toBe('c');
    });

    it('knows which units can be added together', () => {
        expect(pantryMatchesFor(scanned({ unit: 'kg' }), [pantryRow({ unit: 'g' })])[0].unitCompatible).toBe(true);
        expect(pantryMatchesFor(scanned({ unit: 'kg' }), [pantryRow({ unit: null })])[0].unitCompatible).toBe(false);
        expect(convertQuantity(0.856, 'kg', 'grams')).toBe(856);
        expect(convertQuantity(2, 'L', 'ml')).toBe(2000);
        expect(convertQuantity(1, 'each', 'tins')).toBe(1);
        expect(convertQuantity(1, 'kg', 'tins')).toBeNull();
        expect(convertQuantity(1, 'ml', 'kg')).toBeNull();
        expect(toReceiptUnit('Litres')).toBe('L');
        expect(measureOf('bunch')).toBeNull();
    });

    it('suggests adding to stock when it is surely the same, undated or run out; a new row for dated packs', () => {
        const match = (overrides: Record<string, unknown> = {}) => ({ pantryItemId: 'x', name: 'Milk', quantity: 1, unit: null, location: 'fridge', expiresOn: null, score: 0.9, unitCompatible: true, ...overrides });
        expect(suggestRowAction({ suggestedExpiry: '2026-12-10' }, [])).toBe('create');
        expect(suggestRowAction({ suggestedExpiry: '2026-12-10' }, [match()])).toBe('increment');
        expect(suggestRowAction({ suggestedExpiry: null }, [match({ expiresOn: '2026-12-04' })])).toBe('increment');
        expect(suggestRowAction({ suggestedExpiry: '2026-12-10' }, [match({ expiresOn: '2026-12-04', quantity: 0 })])).toBe('increment');
        expect(suggestRowAction({ suggestedExpiry: '2026-12-10' }, [match({ expiresOn: '2026-12-04' })])).toBe('create');
        expect(suggestRowAction({ suggestedExpiry: null }, [match({ score: 0.75 })])).toBe('create');
        expect(suggestRowAction({ suggestedExpiry: null }, [match({ unitCompatible: false })])).toBe('create');
    });

    it('only matches pantry products', () => {
        const { receipt } = sanitizeReceipt(GOOD_RECEIPT, CONTEXT);
        const items = attachPantryMatches(receipt.items, [pantryRow({ name: 'Morning Fresh Dishwashing Liquid' }), pantryRow({ id: 'milk', name: 'Milk' })]);
        expect(items[0]).toMatchObject({ suggestedAction: 'increment' });
        expect(items[0].pantryMatches[0].pantryItemId).toBe('milk');
        expect(items[2].pantryMatches).toEqual([]);
    });
});

// ─── Confirm & Commit ────────────────────────────────────────────────────────

const MILK_ROW = '11111111-1111-4111-8111-111111111111';
const RICE_ROW = '22222222-2222-4222-8222-222222222222';
const SHOPPING = '33333333-3333-4333-8333-333333333333';

const commitBody = (overrides: Record<string, unknown> = {}) => ({
    merchant: 'Woolworths Carindale',
    purchaseDate: '2026-11-28',
    items: [
        { ref: 'i1', name: 'Full Cream Milk 2 L', quantity: 1, unit: 'each', category: 'dairy_eggs', location: 'fridge', expiresOn: '2026-12-06', lineTotal: 3.1, action: 'increment', pantryItemId: MILK_ROW },
        { ref: 'i2', name: 'Cavendish Bananas', quantity: 0.856, unit: 'kg', category: 'produce', location: 'cupboard', expiresOn: '2026-12-03', lineTotal: 3.34, action: 'create' },
        { ref: 'i6', name: 'Basmati Rice', quantity: 500, unit: 'g', category: 'pantry_staple', location: 'cupboard', expiresOn: null, lineTotal: 2.5, action: 'increment', pantryItemId: RICE_ROW },
    ],
    otherPurchases: [
        { name: 'Morning Fresh Dishwashing Liquid 900 ml', quantity: 1, unit: 'each', lineTotal: 8.3, category: 'household' },
        { name: 'Price reduced', quantity: 1, lineTotal: -1.2, category: 'other' },
    ],
    checkShoppingItemIds: [SHOPPING],
    expense: { amount: 16.04, category: 'Alimentation' },
    ...overrides,
});

describe('the commit request', () => {
    it('accepts a confirmed receipt', () => {
        const parsed = parseCommitRequest(commitBody());
        expect(parsed.ok).toBe(true);
    });

    it('refuses what it cannot store, naming the field', () => {
        const refused = (body: unknown) => {
            const parsed = parseCommitRequest(body);
            expect(parsed.ok, JSON.stringify(body)).toBe(false);
            return parsed.ok ? [] : parsed.issues.map((issue) => issue.path);
        };
        expect(refused(commitBody({ purchaseDate: '2026-02-30' }))).toContain('purchaseDate');
        expect(refused(commitBody({ items: [{ ...commitBody().items[0], pantryItemId: null }] }))).toContain('items.0.pantryItemId');
        expect(refused(commitBody({ items: [{ ...commitBody().items[1], unit: 'cups' }] }))).toContain('items.0.unit');
        expect(refused(commitBody({ items: [{ ...commitBody().items[1], quantity: 0 }] }))).toContain('items.0.quantity');
        expect(refused(commitBody({ items: [{ ...commitBody().items[1], location: 'garage' }] }))).toContain('items.0.location');
        expect(refused(commitBody({ items: [commitBody().items[1], commitBody().items[1]] }))).toContain('items');
        expect(refused(commitBody({ checkShoppingItemIds: ['not-an-id'] }))).toContain('checkShoppingItemIds.0');
        expect(refused(commitBody({ expense: { amount: -3, category: 'Alimentation' } }))).toContain('expense.amount');
        expect(refused({ purchaseDate: '2026-11-28', items: [] })).toEqual(['']);
        expect(refused(null)).toContain('purchaseDate');
    });
});

describe('planning the pantry changes', () => {
    it('finds every conflict before anything is written', () => {
        const request = parseCommitRequest(commitBody()) as { ok: true; request: ParsedCommitRequest };
        const { operations, conflicts } = planPantryOperations(request.request.items, [pantryRow({ id: RICE_ROW, unit: 'tins' })]);
        expect(conflicts).toEqual([{ ref: 'i1', reason: 'pantry_item_missing' }, { ref: 'i6', reason: 'unit_mismatch' }]);
        expect(operations.map((operation) => operation.kind)).toEqual(['create']);
    });

    it('converts the quantity into the unit of the row it adds to', () => {
        const request = parseCommitRequest(commitBody()) as { ok: true; request: ParsedCommitRequest };
        const { operations } = planPantryOperations(request.request.items, [pantryRow({ id: MILK_ROW }), pantryRow({ id: RICE_ROW, name: 'Basmati rice', unit: 'kg' })]);
        expect(operations.map((operation) => (operation.kind === 'increment' ? operation.add : operation.quantity))).toEqual([1, 0.856, 0.5]);
        expect(operations[1]).toMatchObject({ kind: 'create', unit: 'kg' });
    });
});

describe('committing in one transaction', () => {
    const notified: string[] = [];
    const notify = (entity: string, action: string) => { notified.push(`${entity}:${action}`); };
    const actor = { familyId: 'family-1', actorId: 'parent-1', occurredAt: new Date('2026-11-28T01:00:00Z') };
    const request = () => (parseCommitRequest(commitBody()) as { ok: true; request: ParsedCommitRequest }).request;
    const statements = () => fakeDb.calls.map((call) => call.text.trim().split(/\s+/).slice(0, 3).join(' '));

    beforeEach(() => {
        fakeDb.calls.length = 0;
        fakeDb.failOn = null;
        fakeDb.released = 0;
        notified.length = 0;
        fakeDb.lockedRows = [
            { id: MILK_ROW, name: 'Milk', quantity: '1.00', unit: null, location: 'fridge', expires_on: '2026-12-01' },
            { id: RICE_ROW, name: 'Basmati rice', quantity: '0.00', unit: 'kg', location: 'cupboard', expires_on: null },
        ];
    });

    it('writes the pantry, the shopping list, the expense and the history, then commits', async () => {
        const result = await withTransaction((tx) => commitStagedReceipt(tx, request(), actor, notify));
        expect(result).toMatchObject({ created: 1, incremented: 2, shoppingChecked: 1, expenseId: 'expense-1', historyRecorded: 4 });
        expect(result.items.map((row) => [row.ref, row.action])).toEqual([['i1', 'increment'], ['i2', 'create'], ['i6', 'increment']]);
        expect(statements()[0]).toBe('BEGIN');
        expect(statements().at(-1)).toBe('COMMIT');
        expect(fakeDb.calls.some((call) => /ROLLBACK/.test(call.text))).toBe(false);
        expect(fakeDb.released).toBe(1);
        expect(notified).toEqual(['pantry:created', 'shopping:updated', 'budget:created']);

        // Milk still at home: 1 + 1, the earlier date kept. Rice had run out: 0.5 kg.
        const updates = fakeDb.calls.filter((call) => /^UPDATE pantry_items/.test(call.text.trim()));
        expect(updates.map((call) => call.params?.slice(0, 3))).toEqual([[2, true, '2026-12-06'], [0.5, false, null]]);
        const inserted = fakeDb.calls.find((call) => /INSERT INTO pantry_items/.test(call.text));
        expect(inserted?.params).toEqual(['family-1', 'Cavendish Bananas', 0.856, 'kg', 'cupboard', '2026-12-03']);
        const expense = fakeDb.calls.find((call) => /INSERT INTO budget_entries/.test(call.text));
        expect(expense?.params).toEqual(['family-1', 'Alimentation', 16.04, 'Woolworths Carindale receipt', '2026-11-28']);
        // The discount is not learnt as a product; the dishwashing liquid is.
        const history = fakeDb.calls.filter((call) => /INSERT INTO pantry_purchase_history/.test(call.text)).map((call) => call.params?.[2]);
        expect(history).toEqual(['Full Cream Milk 2 L', 'Cavendish Bananas', 'Basmati Rice', 'Morning Fresh Dishwashing Liquid 900 ml']);
    });

    it('rolls back and writes nothing when a row conflicts', async () => {
        fakeDb.lockedRows = [];
        const failure = await withTransaction((tx) => commitStagedReceipt(tx, request(), actor, notify)).catch((error) => error);
        expect(failure).toBeInstanceOf(CommitConflictError);
        expect((failure as CommitConflictError).conflicts).toEqual([
            { ref: 'i1', reason: 'pantry_item_missing' },
            { ref: 'i6', reason: 'pantry_item_missing' },
        ]);
        expect(statements()).toEqual(['BEGIN', 'SELECT id, name,', 'ROLLBACK']);
        expect(notified).toEqual([]);
    });

    it('rolls everything back when the database fails half way', async () => {
        fakeDb.failOn = /INSERT INTO budget_entries/;
        await expect(withTransaction((tx) => commitStagedReceipt(tx, request(), actor, notify))).rejects.toThrow('simulated database failure');
        expect(statements().at(-1)).toBe('ROLLBACK');
        expect(fakeDb.calls.some((call) => /COMMIT/.test(call.text))).toBe(false);
        // Nothing announced for writes that never happened.
        expect(notified).toEqual([]);
        expect(fakeDb.released).toBe(1);
    });
});
