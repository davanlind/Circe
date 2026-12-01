// Circe Receipt Scanner: the staged receipt the family edits before anything
// is saved, and the commit request built from it. Pure functions, no React.

import type {
    ReceiptCommitConflict,
    ReceiptCommitRequest,
    ReceiptItemCategory,
    ReceiptPantryLocation,
    ReceiptPantryMatch,
    ReceiptReconciliation,
    ReceiptRowAction,
    ReceiptScanResponse,
    ReceiptUnit,
    ScannedReceiptItem,
} from '@openfamily/shared';

export const RECEIPT_UNITS: ReceiptUnit[] = ['each', 'g', 'kg', 'ml', 'L'];
export const RECEIPT_CATEGORIES: ReceiptItemCategory[] = [
    'produce', 'meat_seafood', 'dairy_eggs', 'bakery', 'deli', 'frozen', 'pantry_staple',
    'snacks', 'drinks', 'household', 'personal_care', 'baby', 'pet', 'other',
];
export const STAGING_LOCATIONS: ReceiptPantryLocation[] = ['fridge', 'freezer', 'cupboard', 'other'];

/** One row as the family is editing it. */
export interface StagedRow {
    id: string;
    source: ScannedReceiptItem;
    include: boolean;
    name: string;
    quantity: string;
    unit: ReceiptUnit;
    category: ReceiptItemCategory;
    location: ReceiptPantryLocation;
    expiresOn: string;
    action: ReceiptRowAction;
    /** The pantry row to add to, when action is 'increment'. */
    pantryItemId: string | null;
    /** Why the last commit refused this row (it was switched to a new item). */
    conflict: ReceiptCommitConflict['reason'] | null;
}

export const parseQuantity = (value: string): number | null => {
    const number = Number(value.replace(',', '.').trim());
    return value.trim() && Number.isFinite(number) && number > 0 ? Math.round(number * 1000) / 1000 : null;
};

export const parseMoney = (value: string): number | null => {
    const number = Number(value.replace(',', '.').replace(/[^0-9.]/g, ''));
    return value.trim() && Number.isFinite(number) ? Math.round(number * 100) / 100 : null;
};

export const stageRows = (scan: ReceiptScanResponse): StagedRow[] =>
    scan.receipt.items.map((item) => ({
        id: item.id,
        source: item,
        include: item.isPantryItem,
        name: item.normalizedName,
        quantity: String(item.quantity),
        unit: item.unit,
        category: item.category,
        location: item.location,
        expiresOn: item.suggestedExpiry ?? '',
        action: item.suggestedAction,
        pantryItemId: item.suggestedAction === 'increment' ? item.pantryMatches[0]?.pantryItemId ?? null : null,
        conflict: null,
    }));

type Measure = { kind: 'count' | 'mass' | 'volume'; factor: number };
const measureOf = (unit: string | null | undefined): Measure | null => {
    const word = String(unit ?? '').trim().toLowerCase();
    if (!word || /^(each|ea|x|pcs?|pieces?|units?|items?)$/.test(word)) return { kind: 'count', factor: 1 };
    if (/^(g|gm|gms|grams?)$/.test(word)) return { kind: 'mass', factor: 1 };
    if (/^(kg|kgs|kilos?|kilograms?)$/.test(word)) return { kind: 'mass', factor: 1000 };
    if (/^(ml|millilit(re|er)s?)$/.test(word)) return { kind: 'volume', factor: 1 };
    if (/^(l|lt|ltr|lit(re|er)s?)$/.test(word)) return { kind: 'volume', factor: 1000 };
    return null;
};

/** The quantity in the pantry row's unit, or null when the two cannot be added (mirrors the server). */
export const convertForRow = (quantity: number, from: ReceiptUnit, toUnit: string | null): number | null => {
    const source = measureOf(from);
    const target = measureOf(toUnit);
    if (!source) return null;
    if (!target) return source.kind === 'count' ? quantity : null;
    if (source.kind !== target.kind) return null;
    return Math.round(((quantity * source.factor) / target.factor) * 1000) / 1000;
};

export const chosenMatch = (row: StagedRow): ReceiptPantryMatch | null =>
    (row.action === 'increment' ? row.source.pantryMatches.find((match) => match.pantryItemId === row.pantryItemId) ?? null : null);

/** Does the row need the family's eye: low confidence, a repaired field, a suspect amount, or a refused commit? */
export const needsReview = (row: StagedRow, reconciliation: ReceiptReconciliation | null): boolean =>
    row.source.confidence === 'low'
    || row.source.flags.some((flag) => flag === 'line_math' || flag === 'price_missing' || flag === 'name_from_raw')
    || Boolean(reconciliation?.suspectItemIds.includes(row.id))
    || row.conflict !== null;

/** Included rows whose quantity cannot be saved. */
export const invalidRows = (rows: readonly StagedRow[]): StagedRow[] =>
    rows.filter((row) => row.include && (!row.name.trim() || parseQuantity(row.quantity) === null
        || (row.action === 'increment' && (!chosenMatch(row) || convertForRow(parseQuantity(row.quantity) ?? 0, row.unit, chosenMatch(row)!.unit) === null))));

/** Reconciliation again, after the family corrected the total (same rule as the server). */
export const reconcileWithTotal = (base: ReceiptReconciliation, total: number | null): ReceiptReconciliation => {
    if (total === null) return { ...base, total: null, status: 'no_total', difference: null, tolerance: 0, suspectItemIds: [] };
    if (total === base.total) return base;
    const tolerance = Math.max(0.05, Math.round(Math.abs(total) * 100 * 0.01) / 100);
    const difference = Math.round((total - base.linesTotal) * 100) / 100;
    if (Math.abs(difference) <= tolerance) return { ...base, total, tolerance, difference, status: 'balanced', suspectItemIds: [] };
    return { ...base, total, tolerance, difference, status: base.unpricedLines > 0 ? 'incomplete' : 'mismatch' };
};

export interface StagedReceiptHeader {
    merchant: string;
    purchaseDate: string;
    currency: string;
}

export interface StagedExpense {
    enabled: boolean;
    amount: string;
    category: string;
}

/** The commit request: approved pantry rows, other purchases for Smart Restock, ticks and the expense. */
export const buildCommitRequest = (
    header: StagedReceiptHeader,
    rows: readonly StagedRow[],
    ticked: ReadonlySet<string>,
    expense: StagedExpense | null,
): ReceiptCommitRequest => {
    const amount = expense?.enabled ? parseMoney(expense.amount) : null;
    return {
        merchant: header.merchant.trim() || null,
        purchaseDate: header.purchaseDate,
        currency: header.currency,
        items: rows.filter((row) => row.include).map((row) => ({
            ref: row.id,
            name: row.name.trim(),
            quantity: parseQuantity(row.quantity) ?? 1,
            unit: row.unit,
            category: row.category,
            location: row.location,
            expiresOn: row.expiresOn || null,
            lineTotal: row.source.lineTotal,
            action: row.action,
            pantryItemId: row.action === 'increment' ? row.pantryItemId : null,
        })),
        // Household products bought but not kept in the pantry still teach
        // Smart Restock (washing powder every month); fees and discounts do not.
        otherPurchases: rows
            .filter((row) => !row.include && !row.source.isPantryItem && (row.source.lineTotal ?? 0) >= 0 && row.name.trim())
            .map((row) => ({
                name: row.name.trim(),
                quantity: parseQuantity(row.quantity),
                unit: row.unit,
                lineTotal: row.source.lineTotal,
                category: row.category,
            })),
        checkShoppingItemIds: [...ticked],
        expense: amount !== null && amount > 0 && expense ? { amount, category: expense.category } : null,
    };
};

/** After a refused commit: the rows it named become new items, marked for the family to check. */
export const applyConflicts = (rows: readonly StagedRow[], conflicts: readonly ReceiptCommitConflict[]): StagedRow[] => {
    const byRef = new Map(conflicts.map((conflict) => [conflict.ref, conflict.reason]));
    return rows.map((row) => {
        const reason = byRef.get(row.id);
        return reason ? { ...row, action: 'create', pantryItemId: null, conflict: reason } : { ...row, conflict: null };
    });
};
