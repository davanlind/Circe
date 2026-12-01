import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, query, registerWithPassword, resetState, startSuite, stopSuite } from './helpers';
import { setReceiptScannerModelForTests } from '../src/services/receiptScanner/read';
import { forgetFamilyTimeZones } from '../src/lib/timeZone';

// Circe Receipt Scanner against PostgreSQL (CI): Gemini is stubbed, the
// parse previews against the real pantry and shopping list, and the commit
// writes everything in one transaction or nothing at all.

beforeAll(startSuite);
afterAll(stopSuite);

let parent: { token: string; user: { id: string } };
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);

const ANSWER = {
    merchant: 'Coles Mt Gravatt',
    purchaseDate: null,
    currency: 'AUD',
    total: 11.4,
    items: [
        { rawName: 'CS FULL CREAM MILK 2L', normalizedName: 'Full Cream Milk 2 L', quantity: 1, unit: 'each', unitPrice: 3.1, lineTotal: 3.1, category: 'dairy_eggs', estimatedShelfLifeDays: 8, storage: 'fridge', isPantryItem: true, confidence: 'high' },
        { rawName: 'SUNRICE BASMATI 1KG', normalizedName: 'Basmati Rice 1 kg', quantity: 1, unit: 'each', unitPrice: 4.5, lineTotal: 4.5, category: 'pantry_staple', estimatedShelfLifeDays: 365, storage: 'cupboard', isPantryItem: true, confidence: 'medium' },
        { rawName: 'BLEACH 1.25L', normalizedName: 'Bleach 1.25 L', quantity: 1, unit: 'each', unitPrice: 3.8, lineTotal: 3.8, category: 'household', estimatedShelfLifeDays: null, storage: 'cupboard', isPantryItem: false, confidence: 'low' },
    ],
};

beforeEach(async () => {
    await resetState();
    forgetFamilyTimeZones();
    parent = await registerWithPassword('parent@example.org');
    process.env.GEMINI_API_KEY = 'test-only-key';
    delete process.env.GEMINI_RECEIPT_MODEL;
});
afterEach(() => {
    setReceiptScannerModelForTests(null);
    delete process.env.GEMINI_API_KEY;
});

const parse = (file: Buffer = JPEG, token = parent.token) =>
    request(app).post('/api/pantry/receipt-scanner/parse').set(bearer(token)).attach('receipt', file, 'receipt.jpg');
const commit = (body: unknown, token = parent.token) =>
    request(app).post('/api/pantry/receipt-scanner/commit').set(bearer(token)).send(body as object);

describe('parsing a receipt', () => {
    it('stages it against the pantry and the shopping list, writing nothing', async () => {
        const milk = (await request(app).post('/api/pantry').set(bearer(parent.token)).send({ name: 'Milk', quantity: 1, location: 'fridge' })).body.data;
        await request(app).post('/api/shopping').set(bearer(parent.token)).send({ name: 'Rice', category: 'Alimentation' });
        let schemaSent: unknown = null;
        setReceiptScannerModelForTests(async (_file, sent, ai) => {
            schemaSent = sent.responseSchema;
            expect(ai.settings.api_key).toBe('test-only-key');
            return { text: JSON.stringify(ANSWER), finishReason: 'STOP' };
        });
        const pantryBefore = (await query('SELECT count(*)::int AS n FROM pantry_items')).rows[0].n;

        const answer = await parse();
        expect(answer.status).toBe(200);
        expect(schemaSent).toMatchObject({ type: 'OBJECT' });
        const data = answer.body.data;
        expect(data.receipt).toMatchObject({ merchant: 'Coles Mt Gravatt', currency: 'AUD', total: 11.4, purchaseDateRead: false });
        expect(data.reconciliation).toMatchObject({ status: 'balanced', linesTotal: 11.4 });
        expect(data.warnings).toContain('date_unreadable');
        expect(data.suggestedExpenseCategory).toBe('Alimentation');
        const [milkRow, rice, bleach] = data.receipt.items;
        expect(milkRow.pantryMatches[0]).toMatchObject({ pantryItemId: milk.id, name: 'Milk', unitCompatible: true });
        expect(milkRow.suggestedAction).toBe('increment');
        expect(rice.pantryMatches).toEqual([]);
        expect(bleach).toMatchObject({ isPantryItem: false, confidence: 'low', pantryMatches: [] });
        expect(data.shoppingMatches).toHaveLength(1);
        expect(data.shoppingMatches[0]).toMatchObject({ shoppingItemName: 'Rice', lineId: rice.id });
        expect(JSON.stringify(answer.body)).not.toContain('test-only-key');
        expect((await query('SELECT count(*)::int AS n FROM pantry_items')).rows[0].n).toBe(pantryBefore);
    });

    it('says when nothing could be read, when Gemini is not configured, and refuses other files', async () => {
        setReceiptScannerModelForTests(async () => ({ text: '{"merchant": null, "items": []}', finishReason: 'STOP' }));
        expect((await parse()).body.error).toBe('no_items');

        setReceiptScannerModelForTests(async () => ({ text: 'not json', finishReason: 'STOP' }));
        const garbled = await parse();
        expect(garbled.status).toBe(502);
        expect(garbled.body.error).toBe('AI_INVALID_RESPONSE');

        delete process.env.GEMINI_API_KEY;
        expect((await parse()).body.error).toBe('RECEIPT_AI_NOT_CONFIGURED');
        expect((await parse(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).status).toBe(415);
        expect((await request(app).post('/api/pantry/receipt-scanner/parse').attach('receipt', JPEG, 'receipt.jpg')).status).toBe(401);
    });
});

describe('committing a receipt', () => {
    it('adds to existing stock, creates new rows, ticks the list, logs one expense and the history', async () => {
        const milk = (await request(app).post('/api/pantry').set(bearer(parent.token)).send({ name: 'Milk', quantity: 1, location: 'fridge', expires_on: '2026-12-01' })).body.data;
        const rice = (await request(app).post('/api/shopping').set(bearer(parent.token)).send({ name: 'Rice', category: 'Alimentation' })).body.data;

        const answer = await commit({
            merchant: 'Coles Mt Gravatt',
            purchaseDate: '2026-11-28',
            items: [
                { ref: 'i1', name: 'Full Cream Milk 2 L', quantity: 1, unit: 'each', category: 'dairy_eggs', location: 'fridge', expiresOn: '2026-12-06', lineTotal: 3.1, action: 'increment', pantryItemId: milk.id },
                { ref: 'i2', name: 'Basmati Rice 1 kg', quantity: 1, unit: 'each', category: 'pantry_staple', location: 'cupboard', expiresOn: null, lineTotal: 4.5, action: 'create' },
            ],
            otherPurchases: [{ name: 'Bleach 1.25 L', quantity: 1, unit: 'each', lineTotal: 3.8, category: 'household' }],
            checkShoppingItemIds: [rice.id],
            expense: { amount: 11.4, category: 'Alimentation' },
        });
        expect(answer.status).toBe(200);
        expect(answer.body.data).toMatchObject({ created: 1, incremented: 1, shoppingChecked: 1, historyRecorded: 3 });

        const pantry = (await request(app).get('/api/pantry').set(bearer(parent.token))).body.data as any[];
        expect(pantry.map((item) => [item.name, item.quantity, item.expires_on]).sort()).toEqual([
            ['Basmati Rice 1 kg', '1.00', null],
            // Still in stock: the earlier date stands.
            ['Milk', '2.00', '2026-12-01'],
        ]);
        const shopping = (await request(app).get('/api/shopping').set(bearer(parent.token))).body.data as any[];
        expect(shopping.find((item) => item.id === rice.id).is_checked).toBe(true);
        const budget = await query('SELECT category, amount, description, date::text AS date FROM budget_entries WHERE user_id = $1', [parent.user.id]);
        expect(budget.rows).toEqual([{ category: 'Alimentation', amount: '11.40', description: 'Coles Mt Gravatt receipt', date: '2026-11-28' }]);
        const history = await query("SELECT display_name, recorded_by FROM pantry_purchase_history WHERE source = 'receipt' ORDER BY display_name");
        expect(history.rows).toEqual([
            { display_name: 'Basmati Rice 1 kg', recorded_by: parent.user.id },
            { display_name: 'Bleach 1.25 L', recorded_by: parent.user.id },
            { display_name: 'Full Cream Milk 2 L', recorded_by: parent.user.id },
        ]);
    });

    it('saves nothing at all when one row conflicts, and says which', async () => {
        const flour = (await request(app).post('/api/pantry').set(bearer(parent.token)).send({ name: 'Flour', quantity: 2, unit: 'kg', location: 'cupboard' })).body.data;
        const answer = await commit({
            purchaseDate: '2026-11-28',
            items: [
                { ref: 'i1', name: 'Bread', quantity: 1, unit: 'each', category: 'bakery', location: 'cupboard', action: 'create' },
                { ref: 'i2', name: 'Plain Flour 1 kg', quantity: 1, unit: 'each', category: 'pantry_staple', location: 'cupboard', action: 'increment', pantryItemId: flour.id },
                { ref: 'i3', name: 'Eggs', quantity: 12, unit: 'each', category: 'dairy_eggs', location: 'fridge', action: 'increment', pantryItemId: '00000000-0000-4000-8000-000000000000' },
            ],
            expense: { amount: 9.5, category: 'Alimentation' },
        });
        expect(answer.status).toBe(409);
        expect(answer.body.error).toBe('commit_conflict');
        expect(answer.body.conflicts).toEqual([{ ref: 'i2', reason: 'unit_mismatch' }, { ref: 'i3', reason: 'pantry_item_missing' }]);
        expect((await query('SELECT name FROM pantry_items')).rows).toEqual([{ name: 'Flour' }]);
        expect((await query('SELECT count(*)::int AS n FROM budget_entries')).rows[0].n).toBe(0);
        expect((await query("SELECT count(*)::int AS n FROM pantry_purchase_history WHERE source = 'receipt'")).rows[0].n).toBe(0);
    });

    it('refuses a malformed request with the fields named', async () => {
        const answer = await commit({ purchaseDate: 'soon', items: [{ ref: 'i1', name: '', quantity: -1, unit: 'cups', category: 'dairy_eggs', location: 'fridge', action: 'create' }] });
        expect(answer.status).toBe(400);
        expect(answer.body.error).toBe('invalid_request');
        expect(answer.body.issues.map((issue: { path: string }) => issue.path)).toEqual(expect.arrayContaining(['purchaseDate', 'items.0.name', 'items.0.quantity', 'items.0.unit']));
    });

    it("never touches another family's pantry or shopping list", async () => {
        const other = await registerWithPassword('other@example.org');
        const theirMilk = (await request(app).post('/api/pantry').set(bearer(other.token)).send({ name: 'Milk', quantity: 1, location: 'fridge' })).body.data;
        const theirItem = (await request(app).post('/api/shopping').set(bearer(other.token)).send({ name: 'Milk', category: 'Alimentation' })).body.data;
        const answer = await commit({
            purchaseDate: '2026-11-28',
            items: [{ ref: 'i1', name: 'Milk', quantity: 1, unit: 'each', category: 'dairy_eggs', location: 'fridge', action: 'increment', pantryItemId: theirMilk.id }],
            checkShoppingItemIds: [theirItem.id],
        });
        expect(answer.status).toBe(409);
        expect(answer.body.conflicts).toEqual([{ ref: 'i1', reason: 'pantry_item_missing' }]);
        const ticked = await commit({ purchaseDate: '2026-11-28', items: [], checkShoppingItemIds: [theirItem.id] });
        expect(ticked.body.data.shoppingChecked).toBe(0);
        expect((await request(app).get('/api/pantry').set(bearer(other.token))).body.data[0].quantity).toBe('1.00');
    });
});
