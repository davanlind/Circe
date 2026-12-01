// Circe Receipt Scanner in the static demo: a sample Woolworths receipt as
// Gemini would read it (no AI here), matched against the demo pantry, and a
// commit that updates the demo store.
import type { ReceiptCommitRequest, ReceiptCommitResult, ReceiptScanResponse, ScannedReceiptItem } from '@openfamily/shared';

type Json = Record<string, unknown>;

export interface DemoScannerStore {
    pantry: Json[];
    shopping: Json[];
    createPantry: (row: Json) => Json;
    updatePantry: (id: string, patch: Json) => void;
    checkShopping: (id: string) => void;
}

const day = (offset: number): string => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const row = (fields: Partial<ScannedReceiptItem> & Pick<ScannedReceiptItem, 'id' | 'rawName' | 'normalizedName' | 'lineTotal' | 'category'>): ScannedReceiptItem => ({
    quantity: 1,
    unit: 'each',
    unitPrice: fields.lineTotal,
    location: 'cupboard',
    estimatedShelfLifeDays: null,
    suggestedExpiry: null,
    isPantryItem: true,
    confidence: 'high',
    flags: [],
    pantryMatches: [],
    suggestedAction: 'create',
    ...fields,
});

const pantryMatch = (store: DemoScannerStore, id: string, score: number, unitCompatible: boolean) => {
    const found = store.pantry.find((item) => item.id === id);
    if (!found) return [];
    return [{
        pantryItemId: id,
        name: String(found.name),
        quantity: found.quantity === null ? null : Number(found.quantity),
        unit: (found.unit as string | null) ?? null,
        location: String(found.location),
        expiresOn: (found.expires_on as string | null) ?? null,
        score,
        unitCompatible,
    }];
};

const sampleScan = (store: DemoScannerStore): ReceiptScanResponse => {
    const peas = pantryMatch(store, 'pa3', 0.9, true);
    const pasta = pantryMatch(store, 'pa4', 0.86, true);
    const yoghurt = pantryMatch(store, 'pa1', 0.76, true);
    const milk = pantryMatch(store, 'pa2', 0.8, false);
    const items: ScannedReceiptItem[] = [
        row({ id: 'i1', rawName: 'WW FC MILK 2L', normalizedName: 'Full Cream Milk 2 L', lineTotal: 3.1, category: 'dairy_eggs', location: 'fridge', estimatedShelfLifeDays: 8, suggestedExpiry: day(8), pantryMatches: milk }),
        row({ id: 'i2', rawName: 'BANANA CAVENDISH', normalizedName: 'Cavendish Bananas', quantity: 0.856, unit: 'kg', unitPrice: 3.9, lineTotal: 3.34, category: 'produce', estimatedShelfLifeDays: 5, suggestedExpiry: day(5) }),
        row({ id: 'i3', rawName: 'SAN REMO SPAG 500G', normalizedName: 'Spaghetti 500 g', quantity: 2, unitPrice: 1.8, lineTotal: 3.6, category: 'pantry_staple', estimatedShelfLifeDays: 365, suggestedExpiry: day(365), pantryMatches: pasta, suggestedAction: pasta.length ? 'increment' : 'create' }),
        row({ id: 'i4', rawName: 'BIRDS EYE PEAS 1KG', normalizedName: 'Garden Peas 1 kg', unit: 'kg', lineTotal: 3.5, category: 'frozen', location: 'freezer', estimatedShelfLifeDays: 120, suggestedExpiry: day(120), confidence: 'medium', pantryMatches: peas, suggestedAction: peas.length ? 'increment' : 'create' }),
        row({ id: 'i5', rawName: 'CHOB GRK YOG 9O7G', normalizedName: 'Greek Yoghurt 907 g', lineTotal: 6, unitPrice: 5.5, category: 'dairy_eggs', location: 'fridge', estimatedShelfLifeDays: 14, suggestedExpiry: day(14), confidence: 'low', flags: ['line_math'], pantryMatches: yoghurt }),
        row({ id: 'i6', rawName: 'MORNING FRESH 900ML', normalizedName: 'Morning Fresh Dishwashing Liquid 900 ml', lineTotal: 4.5, category: 'household', isPantryItem: false }),
        row({ id: 'i7', rawName: 'PRICE REDUCED', normalizedName: 'Price reduced', lineTotal: -1, unitPrice: -1, category: 'other', isPantryItem: false }),
        row({ id: 'i8', rawName: 'REUSABLE BAG', normalizedName: 'Bag fee', lineTotal: 0.15, category: 'other', isPantryItem: false }),
    ];
    const linesTotal = Math.round(items.reduce((sum, item) => sum + (item.lineTotal ?? 0), 0) * 100) / 100;
    const total = 23.2;
    // Words on the demo shopping list, and the receipt row each one was bought as.
    const wanted: Array<[string, string]> = [['milk', 'i1'], ['lait', 'i1'], ['banana', 'i2'], ['banane', 'i2'], ['pasta', 'i3'], ['pâtes', 'i3'], ['spaghetti', 'i3']];
    const shoppingMatches = store.shopping
        .filter((item) => !item.is_checked)
        .map((item) => ({ item, hit: wanted.find(([word]) => String(item.name).toLowerCase().includes(word)) }))
        .filter((entry): entry is { item: Json; hit: [string, string] } => Boolean(entry.hit))
        .slice(0, 2)
        .map(({ item, hit }) => {
            const line = items.find((candidate) => candidate.id === hit[1])!;
            return { shoppingItemId: String(item.id), shoppingItemName: String(item.name), lineId: line.id, lineName: line.normalizedName, score: 0.9 };
        });
    return {
        receipt: { merchant: 'Woolworths Carindale', purchaseDate: day(0), purchaseDateRead: true, currency: 'AUD', total, items },
        reconciliation: {
            status: 'balanced',
            total,
            linesTotal,
            difference: Math.round((total - linesTotal) * 100) / 100,
            tolerance: 0.23,
            pricedLines: items.length,
            unpricedLines: 0,
            suspectItemIds: [],
        },
        shoppingMatches,
        suggestedExpenseCategory: 'Alimentation',
        warnings: [],
        model: 'demo',
    };
};

export async function demoReceiptScanner(path: string, body: Json, store: DemoScannerStore): Promise<unknown> {
    if (path === '/api/pantry/receipt-scanner/parse') {
        // Gemini takes a few seconds; so does the demo, so the reading can be seen.
        await new Promise((resolve) => setTimeout(resolve, 2200));
        return sampleScan(store);
    }
    if (path === '/api/pantry/receipt-scanner/commit') {
        const request = body as unknown as ReceiptCommitRequest;
        const result: ReceiptCommitResult = { created: 0, incremented: 0, shoppingChecked: 0, expenseId: request.expense ? 'demo' : null, historyRecorded: request.items?.length ?? 0, items: [] };
        for (const item of request.items ?? []) {
            const target = item.action === 'increment' ? store.pantry.find((entry) => entry.id === item.pantryItemId) : undefined;
            if (target) {
                const held = Number(target.quantity ?? 0);
                store.updatePantry(String(target.id), { quantity: String(Math.round((Math.max(0, held) + item.quantity) * 100) / 100) });
                result.incremented += 1;
                result.items.push({ ref: item.ref, action: 'increment', pantryItemId: String(target.id) });
            } else {
                const created = store.createPantry({
                    name: item.name,
                    quantity: String(item.quantity),
                    unit: item.unit === 'each' ? null : item.unit,
                    location: item.location,
                    expires_on: item.expiresOn ?? null,
                    barcode: null,
                    notes: null,
                });
                result.created += 1;
                result.items.push({ ref: item.ref, action: 'create', pantryItemId: String(created.id) });
            }
        }
        for (const id of request.checkShoppingItemIds ?? []) {
            store.checkShopping(id);
            result.shoppingChecked += 1;
        }
        return result;
    }
    return undefined;
}
