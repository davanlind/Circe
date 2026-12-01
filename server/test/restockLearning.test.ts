import { describe, expect, it } from 'vitest';
import { itemSimilarity, matchItems, normaliseItemName, SAME_ITEM_THRESHOLD } from '../src/lib/itemNames';
import { computeCadence, daysBetween, isStale, resolveItemKey } from '../src/lib/restock';
import { sniffReceiptFile, validateReceipt } from '../src/services/ai/receipt';

// Circe: the arithmetic behind receipt matching and Smart Restock. No
// database: these are the pure parts, checked on their own.

describe('a product name', () => {
    it.each([
        ['Woolworths Full Cream Milk 2L', 'full cream milk'],
        ['WW Bananas 1KG', 'banana'],
        ['Free Range Eggs 12pk', 'free range egg'],
        ['Coles Baby Spinach (120g)', 'baby spinach'],
        ['Strawberries 250 g', 'strawberry'],
        ['Tim Tam Cookies', 'tim tam cookie'],
        ['Tomatoes', 'tomato'],
        ['Hummus', 'hummus'],
        ['Crème fraîche', 'creme fraiche'],
        ['7up 1.25L', '7up'],
        ['Coles', 'coles'],
    ])('%s is reduced to "%s"', (name, normalised) => {
        expect(normaliseItemName(name)).toBe(normalised);
    });

    it('matches what is the same thing to buy, and not what only shares a word', () => {
        expect(itemSimilarity('milk', 'Woolworths Full Cream Milk 2L')).toBeGreaterThanOrEqual(SAME_ITEM_THRESHOLD);
        expect(itemSimilarity('Bananas', 'banana')).toBe(1);
        expect(itemSimilarity('eggs', 'Free Range Eggs 12pk')).toBeGreaterThanOrEqual(SAME_ITEM_THRESHOLD);
        expect(itemSimilarity('milk', 'Cadbury Dairy Milk Chocolate')).toBeLessThan(SAME_ITEM_THRESHOLD);
        expect(itemSimilarity('apple', 'apple juice')).toBeLessThan(SAME_ITEM_THRESHOLD);
        expect(itemSimilarity('tomato', 'tomato sauce')).toBeLessThan(SAME_ITEM_THRESHOLD);
        expect(itemSimilarity('bread', 'milk')).toBeLessThan(0.3);
    });

    it('pairs receipt lines with shopping items one to one, best first', () => {
        const lines = [
            { id: 'l1', name: 'Woolworths Full Cream Milk 2 L', genericName: 'milk' },
            { id: 'l2', name: 'Pura Light Start Milk 1 L', genericName: 'milk' },
            { id: 'l3', name: 'Cavendish Bananas', genericName: 'banana' },
            { id: 'l4', name: 'Cadbury Dairy Milk Chocolate 180 g', genericName: 'chocolate' },
        ];
        const shopping = [{ id: 's1', name: 'Milk' }, { id: 's2', name: 'Bananas' }, { id: 's3', name: 'Dishwashing liquid' }];
        const pairs = matchItems(lines, shopping, (line) => [line.genericName, line.name], (item) => item.name);
        expect(pairs.map((pair) => [pair.candidate.id, pair.target.id])).toEqual([['l1', 's1'], ['l3', 's2']]);
    });

    it('joins the history of a product it already knows by another name', () => {
        expect(resolveItemKey({ name: 'Full Cream Milk 2L' }, ['milk', 'bread'])).toBe('milk');
        expect(resolveItemKey({ name: 'Woolworths Full Cream Milk 2 L', genericName: 'milk' }, [])).toBe('milk');
        expect(resolveItemKey({ name: 'Milk chocolate' }, ['milk'])).toBe('milk chocolate');
    });
});

describe('a restock cadence', () => {
    it('needs two separate purchases', () => {
        expect(computeCadence([])).toBeNull();
        expect(computeCadence(['2026-11-01'])).toBeNull();
        // A receipt on Sunday and the item ticked off on Monday are one shop.
        expect(computeCadence(['2026-11-01', '2026-11-02'])).toBeNull();
    });

    it('is the mean gap between purchases, and says when the next one is due', () => {
        const cadence = computeCadence(['2026-11-01', '2026-11-07', '2026-11-13', '2026-11-13', '2026-11-19']);
        expect(cadence).toMatchObject({
            purchaseDays: ['2026-11-01', '2026-11-07', '2026-11-13', '2026-11-19'],
            avgIntervalDays: 6,
            lastPurchasedOn: '2026-11-19',
            nextDueOn: '2026-11-25',
        });
    });

    it('follows recent habits: only the last six gaps count', () => {
        const days = ['2026-01-01', '2026-02-01', '2026-03-01', '2026-03-08', '2026-03-15', '2026-03-22', '2026-03-29', '2026-04-05', '2026-04-12'];
        expect(computeCadence(days)?.avgIntervalDays).toBe(7);
    });

    it('goes stale once long overdue', () => {
        const cadence = computeCadence(['2026-10-01', '2026-10-08'])!;
        expect(cadence.nextDueOn).toBe('2026-10-15');
        expect(isStale(cadence, '2026-10-20')).toBe(false);
        expect(isStale(cadence, '2026-11-30')).toBe(true);
        expect(daysBetween('2026-10-15', '2026-11-30')).toBe(46);
    });
});

describe('a receipt read by Gemini', () => {
    const today = '2026-11-30';

    it('is checked field by field, and gets a use-by date from its shelf life', () => {
        const receipt = validateReceipt({
            storeName: 'Woolworths Carindale',
            storeChain: 'woolworths',
            purchaseDate: '2026-11-28',
            total: 23.45,
            items: [
                { rawText: 'WW FC MILK 2L', name: 'Woolworths Full Cream Milk 2 L', genericName: 'Milk', quantity: 2, unit: '', linePrice: 6.2, category: 'dairy_eggs', isPantryItem: true, location: 'fridge', shelfLifeDays: 8 },
                { rawText: 'BANANA CAVENDISH', name: 'Cavendish Bananas', genericName: 'banana', quantity: 0.856, unit: 'kg', linePrice: 3.34, category: 'produce', isPantryItem: true, location: 'cupboard', shelfLifeDays: 5 },
                { rawText: 'MORNING FRESH 900ML', name: 'Morning Fresh Dishwashing Liquid 900 mL', genericName: 'dishwashing liquid', quantity: 1, unit: '', linePrice: 5.5, category: 'household', isPantryItem: false, location: 'cupboard', shelfLifeDays: 0 },
                { rawText: 'MYSTERY', name: '', genericName: '', quantity: 1, unit: '', linePrice: 1, category: 'nonsense', isPantryItem: true, location: 'attic', shelfLifeDays: 0 },
                { rawText: '', name: '', genericName: '', quantity: 1, unit: '', linePrice: 1, category: 'other', isPantryItem: true, location: 'fridge', shelfLifeDays: 0 },
            ],
        }, today);

        expect(receipt.store).toEqual({ name: 'Woolworths Carindale', chain: 'woolworths' });
        expect(receipt.purchaseDate).toBe('2026-11-28');
        expect(receipt.purchaseDateRead).toBe(true);
        expect(receipt.total).toBe(23.45);
        expect(receipt.lines.map((line) => [line.id, line.name, line.genericName, line.quantity, line.unit, line.useByDate])).toEqual([
            ['l1', 'Woolworths Full Cream Milk 2 L', 'milk', 2, null, '2026-12-06'],
            ['l2', 'Cavendish Bananas', 'banana', 0.856, 'kg', '2026-12-03'],
            ['l3', 'Morning Fresh Dishwashing Liquid 900 mL', 'dishwashing liquid', 1, null, null],
            // A line with only its printed text keeps it as its name; an unknown
            // category or place falls back to a sensible one.
            ['l4', 'MYSTERY', 'mystery', 1, null, null],
        ]);
        expect(receipt.lines[3]).toMatchObject({ category: 'other', location: 'cupboard' });
    });

    it('takes today when the date is missing, impossible, in the future or years old', () => {
        for (const purchaseDate of ['', '2026-02-30', '2026-12-25', '2019-01-01', '30/11/2026']) {
            const receipt = validateReceipt({ purchaseDate, items: [] }, today);
            expect(receipt.purchaseDate).toBe(today);
            expect(receipt.purchaseDateRead).toBe(false);
        }
        expect(validateReceipt({ total: 0, items: [] }, today).total).toBeNull();
    });

    it('fills the shelf life from the category when Gemini gives none', () => {
        const receipt = validateReceipt({
            purchaseDate: today,
            items: [{ rawText: 'MINCE', name: 'Beef Mince 500 g', genericName: 'beef mince', quantity: 1, unit: '', linePrice: 7, category: 'meat_seafood', isPantryItem: true, location: 'fridge', shelfLifeDays: 0 }],
        }, today);
        expect(receipt.lines[0].useByDate).toBe('2026-12-03');
    });
});

describe('a receipt file', () => {
    const bytes = (...values: Array<number | string>) => Buffer.concat(values.map((value) =>
        (typeof value === 'string' ? Buffer.from(value, 'latin1') : Buffer.from([value]))));
    const padding = Buffer.alloc(16);

    it('is known by its first bytes, not by what it claims to be', () => {
        expect(sniffReceiptFile(Buffer.concat([bytes(0xff, 0xd8, 0xff, 0xe0), padding]))).toBe('image/jpeg');
        expect(sniffReceiptFile(Buffer.concat([bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a), padding]))).toBe('image/png');
        expect(sniffReceiptFile(Buffer.concat([bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '), padding]))).toBe('image/webp');
        expect(sniffReceiptFile(Buffer.concat([bytes('%PDF-1.7\n'), padding]))).toBe('application/pdf');
        expect(sniffReceiptFile(Buffer.concat([bytes(0, 0, 0, 24, 'ftypheic'), padding]))).toBe('image/heic');
        expect(sniffReceiptFile(Buffer.concat([bytes(0, 0, 0, 24, 'ftypmif1'), padding]))).toBe('image/heif');
        expect(sniffReceiptFile(Buffer.concat([bytes('<svg xmlns="http://www.w3.org/2000/svg">'), padding]))).toBeNull();
        expect(sniffReceiptFile(Buffer.from('tiny'))).toBeNull();
    });
});
