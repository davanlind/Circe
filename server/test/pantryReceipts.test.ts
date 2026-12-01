import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, query, registerWithPassword, resetState, startSuite, stopSuite } from './helpers';
import { setReceiptReaderForTests } from '../src/services/ai/receipt';
import { forgetFamilyTimeZones } from '../src/lib/timeZone';

// Circe: a receipt read by Gemini fills the pantry, ticks the shopping list
// and adds one budget expense in one go; every purchase teaches Smart Restock
// when the family usually buys a product again.

beforeAll(startSuite);
afterAll(stopSuite);

let parent: { token: string; user: { id: string } };
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);

const RECEIPT = {
    storeName: 'Woolworths Carindale',
    storeChain: 'woolworths',
    purchaseDate: '',
    total: 14.9,
    items: [
        { rawText: 'WW FC MILK 2L', name: 'Woolworths Full Cream Milk 2 L', genericName: 'milk', quantity: 1, unit: '', linePrice: 3.1, category: 'dairy_eggs', isPantryItem: true, location: 'fridge', shelfLifeDays: 8 },
        { rawText: 'BANANA CAVENDISH', name: 'Cavendish Bananas', genericName: 'banana', quantity: 0.9, unit: 'kg', linePrice: 3.5, category: 'produce', isPantryItem: true, location: 'cupboard', shelfLifeDays: 5 },
        { rawText: 'MORNING FRESH 900ML', name: 'Morning Fresh Dishwashing Liquid 900 mL', genericName: 'dishwashing liquid', quantity: 1, unit: '', linePrice: 8.3, category: 'household', isPantryItem: false, location: 'cupboard', shelfLifeDays: 0 },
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
    setReceiptReaderForTests(null);
    delete process.env.GEMINI_API_KEY;
});

const scan = (file: Buffer = JPEG, token = parent.token) =>
    request(app).post('/api/pantry/receipts/scan').set(bearer(token)).attach('receipt', file, 'receipt.jpg');

describe('scanning a receipt', () => {
    it('sends the photo to Gemini with the receipt model, and previews it against the shopping list', async () => {
        await request(app).post('/api/shopping').set(bearer(parent.token)).send({ name: 'Milk', category: 'Alimentation' });
        await request(app).post('/api/shopping').set(bearer(parent.token)).send({ name: 'Bread', category: 'Alimentation' });
        const seen: Array<{ mimeType: string; bytes: number; model: string; key: string | null }> = [];
        setReceiptReaderForTests(async (file, _prompt, settings) => {
            seen.push({ mimeType: file.mimeType, bytes: file.data.length, model: settings.model, key: settings.api_key });
            return RECEIPT;
        });

        const answer = await scan();
        expect(answer.status).toBe(200);
        expect(seen).toEqual([{ mimeType: 'image/jpeg', bytes: JPEG.length, model: 'gemini-3.5-flash-lite', key: 'test-only-key' }]);
        const data = answer.body.data;
        expect(data.store).toEqual({ name: 'Woolworths Carindale', chain: 'woolworths' });
        expect(data.total).toBe(14.9);
        expect(data.currency).toBe('AUD');
        expect(data.suggestedBudgetCategory).toBe('Alimentation');
        expect(data.lines.map((line: any) => [line.name, line.isPantryItem, line.location])).toEqual([
            ['Woolworths Full Cream Milk 2 L', true, 'fridge'],
            ['Cavendish Bananas', true, 'cupboard'],
            ['Morning Fresh Dishwashing Liquid 900 mL', false, 'cupboard'],
        ]);
        expect(data.shoppingMatches).toHaveLength(1);
        expect(data.shoppingMatches[0]).toMatchObject({ shoppingItemName: 'Milk', lineId: 'l1' });
        // Never the key.
        expect(JSON.stringify(answer.body)).not.toContain('test-only-key');
    });

    it('uses the model named in GEMINI_RECEIPT_MODEL', async () => {
        process.env.GEMINI_RECEIPT_MODEL = 'gemini-test-model';
        let model = '';
        setReceiptReaderForTests(async (_file, _prompt, settings) => { model = settings.model; return RECEIPT; });
        expect((await scan()).status).toBe(200);
        expect(model).toBe('gemini-test-model');
    });

    it('says so when no Gemini key is configured', async () => {
        delete process.env.GEMINI_API_KEY;
        setReceiptReaderForTests(async () => { throw new Error('nobody should be asked'); });
        const answer = await scan();
        expect(answer.status).toBe(400);
        expect(answer.body.error).toBe('RECEIPT_AI_NOT_CONFIGURED');
    });

    it('refuses what is not a receipt image or PDF, and a request without a file', async () => {
        setReceiptReaderForTests(async () => { throw new Error('nobody should be asked'); });
        expect((await scan(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).status).toBe(415);
        expect((await request(app).post('/api/pantry/receipts/scan').set(bearer(parent.token)).send({ receipt: 'x' })).status).toBe(400);
        expect((await request(app).post('/api/pantry/receipts/scan').attach('receipt', JPEG, 'receipt.jpg')).status).toBe(401);
    });
});

describe('applying a receipt', () => {
    const apply = (body: unknown, token = parent.token) =>
        request(app).post('/api/pantry/receipts/apply').set(bearer(token)).send(body as object);

    it('fills the pantry, ticks the shopping list, adds one expense and records every purchase', async () => {
        const milk = (await request(app).post('/api/shopping').set(bearer(parent.token)).send({ name: 'Milk', category: 'Alimentation' })).body.data;
        // Rice with no date is topped up; the milk already in the fridge keeps its own date.
        await request(app).post('/api/pantry').set(bearer(parent.token)).send({ name: 'Basmati Rice', quantity: 1, location: 'cupboard' });
        await request(app).post('/api/pantry').set(bearer(parent.token)).send({ name: 'Woolworths Full Cream Milk 2 L', quantity: 1, location: 'fridge', expires_on: '2026-12-01' });

        const answer = await apply({
            store: 'Woolworths Carindale',
            purchaseDate: '2026-11-28',
            total: 21.9,
            pantryItems: [
                { name: 'Woolworths Full Cream Milk 2 L', genericName: 'milk', quantity: 1, location: 'fridge', useByDate: '2026-12-06', linePrice: 3.1, category: 'dairy_eggs' },
                { name: 'Basmati Rice', genericName: 'rice', quantity: 2, location: 'cupboard', useByDate: null, linePrice: 7, category: 'pantry_staple' },
                { name: 'Cavendish Bananas', genericName: 'banana', quantity: 0.9, unit: 'kg', location: 'cupboard', useByDate: '2026-12-03', linePrice: 3.5, category: 'produce' },
            ],
            otherPurchases: [{ name: 'Morning Fresh Dishwashing Liquid 900 mL', genericName: 'dishwashing liquid', quantity: 1, linePrice: 8.3, category: 'household' }],
            checkShoppingItemIds: [milk.id],
            budget: { enabled: true, category: 'Alimentation' },
        });
        expect(answer.status).toBe(200);
        expect(answer.body.data).toMatchObject({ pantryAdded: 2, pantryRestocked: 1, shoppingChecked: 1, historyRecorded: 4 });

        const pantry = (await request(app).get('/api/pantry').set(bearer(parent.token))).body.data as any[];
        expect(pantry.map((item) => [item.name, item.quantity, item.expires_on]).sort()).toEqual([
            ['Basmati Rice', '3.00', null],
            ['Cavendish Bananas', '0.90', '2026-12-03'],
            ['Woolworths Full Cream Milk 2 L', '1.00', '2026-12-01'],
            ['Woolworths Full Cream Milk 2 L', '1.00', '2026-12-06'],
        ]);
        const shopping = (await request(app).get('/api/shopping').set(bearer(parent.token))).body.data as any[];
        expect(shopping.find((item) => item.id === milk.id).is_checked).toBe(true);

        const budget = await query('SELECT category, amount, description, date::text AS date, is_expense FROM budget_entries WHERE user_id = $1', [parent.user.id]);
        expect(budget.rows).toEqual([{ category: 'Alimentation', amount: '21.90', description: 'Woolworths Carindale receipt', date: '2026-11-28', is_expense: true }]);

        const history = await query(
            `SELECT normalized_name, source, store, unit_price FROM pantry_purchase_history
             WHERE user_id = $1 AND source = 'receipt' ORDER BY normalized_name`,
            [parent.user.id],
        );
        // A product the family already had joins that product's history: the
        // receipt's "milk" is the "full cream milk" put away by hand before.
        expect(history.rows.map((row) => [row.normalized_name, row.store, row.unit_price])).toEqual([
            ['banana', 'Woolworths Carindale', '3.89'],
            ['basmati rice', 'Woolworths Carindale', '3.50'],
            ['dishwashing liquid', 'Woolworths Carindale', '8.30'],
            ['full cream milk', 'Woolworths Carindale', '3.10'],
        ]);
    });

    it('refuses what it cannot apply, and changes nothing', async () => {
        for (const body of [
            {},
            { purchaseDate: '2026-02-30', pantryItems: [{ name: 'Milk', location: 'fridge' }] },
            { pantryItems: [{ name: '', location: 'fridge' }] },
            { pantryItems: [{ name: 'Milk', location: 'garage' }] },
            { pantryItems: [{ name: 'Milk', location: 'fridge', useByDate: 'soon' }] },
            { checkShoppingItemIds: ['not-an-id'] },
            { budget: { enabled: true, category: 'Alimentation' } },
        ]) {
            expect((await apply(body)).status, JSON.stringify(body)).toBe(400);
        }
        expect((await request(app).get('/api/pantry').set(bearer(parent.token))).body.data).toEqual([]);
        expect((await query('SELECT count(*)::int AS n FROM budget_entries')).rows[0].n).toBe(0);
    });

    it("never ticks another family's shopping item", async () => {
        const other = await registerWithPassword('other@example.org');
        const theirs = (await request(app).post('/api/shopping').set(bearer(other.token)).send({ name: 'Milk', category: 'Alimentation' })).body.data;
        const answer = await apply({ checkShoppingItemIds: [theirs.id], pantryItems: [{ name: 'Milk', location: 'fridge' }] });
        expect(answer.status).toBe(200);
        expect(answer.body.data.shoppingChecked).toBe(0);
        expect((await request(app).get('/api/shopping').set(bearer(other.token))).body.data[0].is_checked).toBe(false);
    });
});

describe('Smart Restock', () => {
    const suggestions = async (token = parent.token) =>
        (await request(app).get('/api/pantry/restock-suggestions').set(bearer(token))).body.data;
    const bought = (name: string, daysAgo: number, source = 'receipt') => query(
        `INSERT INTO pantry_purchase_history (user_id, normalized_name, display_name, source, location, occurred_at)
         VALUES ($1, $2, $3, $4, 'fridge', now() - make_interval(days => $5::int))`,
        [parent.user.id, name.toLowerCase(), name, source, daysAgo],
    );

    it('learns a cadence from two purchases, and suggests what is due', async () => {
        await bought('Milk', 12);
        await bought('Milk', 6);
        await bought('Bread', 3);
        const overview = await suggestions();
        expect(overview).toMatchObject({ trackedItems: 2, learnedItems: 1, windowDays: 3 });
        expect(overview.suggestions).toHaveLength(1);
        expect(overview.suggestions[0]).toMatchObject({ key: 'milk', name: 'Milk', avgIntervalDays: 6, daysSinceLast: 6, dueInDays: 0, purchaseCount: 2 });
    });

    it('leaves out what is not due yet, already on the list, snoozed or dismissed', async () => {
        await bought('Milk', 12);
        await bought('Milk', 6);
        await bought('Eggs', 20);
        await bought('Eggs', 10);
        await bought('Cheese', 60);
        await bought('Cheese', 30);
        // Every 28 days, bought 2 days ago: not due for weeks.
        await bought('Rice', 30);
        await bought('Rice', 2);
        expect((await suggestions()).suggestions.map((s: any) => s.key)).toEqual(['cheese', 'eggs', 'milk']);

        const added = await request(app).post('/api/pantry/restock-suggestions/add-to-shopping').set(bearer(parent.token)).send({ key: 'milk' });
        expect(added.status).toBe(200);
        expect(added.body.data).toMatchObject({ name: 'Milk', category: 'Alimentation', is_checked: false });
        expect((await suggestions()).suggestions.map((s: any) => s.key)).toEqual(['cheese', 'eggs']);

        expect((await request(app).post('/api/pantry/restock-suggestions/snooze').set(bearer(parent.token)).send({ key: 'eggs' })).status).toBe(200);
        expect((await suggestions()).suggestions.map((s: any) => s.key)).toEqual(['cheese']);

        expect((await request(app).post('/api/pantry/restock-suggestions/dismiss').set(bearer(parent.token)).send({ key: 'cheese' })).status).toBe(200);
        expect((await suggestions()).suggestions).toEqual([]);
        // Dismissed until it is bought again: the next purchase starts afresh.
        await bought('Cheese', 0);
        const latest = await query(
            "SELECT dismissed_at FROM pantry_purchase_history WHERE normalized_name = 'cheese' ORDER BY occurred_at DESC LIMIT 1",
        );
        expect(latest.rows[0].dismissed_at).toBeNull();

        expect((await request(app).post('/api/pantry/restock-suggestions/snooze').set(bearer(parent.token)).send({ key: 'caviar' })).status).toBe(404);
        expect((await request(app).post('/api/pantry/restock-suggestions/snooze').set(bearer(parent.token)).send({ key: 'milk', days: 0 })).status).toBe(400);
    });

    it('records a purchase when a shopping item is ticked, and takes it back when unticked', async () => {
        const item = (await request(app).post('/api/shopping').set(bearer(parent.token)).send({ name: 'Bananas', category: 'Alimentation' })).body.data;
        const count = async () => (await query("SELECT count(*)::int AS n FROM pantry_purchase_history WHERE source = 'shopping'")).rows[0].n;
        await request(app).put(`/api/shopping/${item.id}`).set(bearer(parent.token)).send({ is_checked: true });
        expect(await count()).toBe(1);
        await request(app).put(`/api/shopping/${item.id}`).set(bearer(parent.token)).send({ is_checked: false });
        expect(await count()).toBe(0);
    });

    it('records a product added to the pantry, a restock, and a product run out', async () => {
        const added = (await request(app).post('/api/pantry').set(bearer(parent.token)).send({ name: 'Yoghurt', quantity: 1, location: 'fridge' })).body.data;
        await request(app).put(`/api/pantry/${added.id}`).set(bearer(parent.token)).send({ quantity: 0 });
        const events = await query("SELECT event, normalized_name FROM pantry_purchase_history WHERE source = 'pantry' ORDER BY created_at");
        expect(events.rows).toEqual([{ event: 'purchased', normalized_name: 'yoghurt' }, { event: 'consumed', normalized_name: 'yoghurt' }]);
    });

    it('belongs to one family', async () => {
        await bought('Milk', 12);
        await bought('Milk', 6);
        const other = await registerWithPassword('other@example.org');
        expect((await suggestions(other.token)).suggestions).toEqual([]);
        expect((await request(app).post('/api/pantry/restock-suggestions/dismiss').set(bearer(other.token)).send({ key: 'milk' })).status).toBe(404);
        expect((await request(app).get('/api/pantry/restock-suggestions')).status).toBe(401);
    });
});
