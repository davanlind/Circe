// ─── Circe Receipt Scanner (Pantry & Budget Stager) ──────────────────────────
// The wire contract of /api/pantry/receipt-scanner/*: a receipt photo or PDF
// is read by Gemini into a staged receipt the family reviews and edits; only
// the rows it approves are committed, in one transaction. Nothing is written
// while the receipt is being read.
//
// Imported as types only (erased at build time) by the server and the client.

import type { ReceiptItemCategory, ReceiptShoppingMatch } from './types';

/** How sure the reading of one row is. */
export type ReceiptConfidence = 'high' | 'medium' | 'low';

/**
 * Metric units only. Quantities are stored metric; the household's kitchen
 * setting (Settings > Household units) converts them for display.
 * 'each' is a count and is stored without a unit in the pantry.
 */
export type ReceiptUnit = 'each' | 'g' | 'kg' | 'ml' | 'L';

/** Where a product is kept: the pantry's own places. */
export type ReceiptPantryLocation = 'fridge' | 'freezer' | 'cupboard' | 'other';

/** Why a row deserves a second look, beyond the model's own confidence. */
export type ReceiptItemFlag =
    /** Quantity × unit price does not give the line total. */
    | 'line_math'
    /** No amount could be read for the row. */
    | 'price_missing'
    /** The line total was worked out from quantity × unit price. */
    | 'price_computed'
    /** No clean name was given: the printed text is used. */
    | 'name_from_raw'
    /** No usable quantity was read: 1 is assumed. */
    | 'quantity_assumed'
    /** No category was read: 'other' is assumed. */
    | 'category_assumed'
    /** The shelf life is the category's usual one, not the model's estimate. */
    | 'shelf_life_assumed';

/** An existing pantry row a scanned product may be more of. */
export interface ReceiptPantryMatch {
    pantryItemId: string;
    name: string;
    /** As stored (a decimal), null when the pantry row has no quantity. */
    quantity: number | null;
    unit: string | null;
    location: string;
    expiresOn: string | null;
    /** 0..1, how close the names are. */
    score: number;
    /** True when the scanned quantity can be added to this row (same or convertible unit). */
    unitCompatible: boolean;
}

export type ReceiptRowAction = 'create' | 'increment';

/** One priced row of the receipt, read by Gemini and checked by the server. */
export interface ScannedReceiptItem {
    /** Unique within one scan ('i1', 'i2'...). */
    id: string;
    /** The row as printed, e.g. "WW FC MILK 2L". */
    rawName: string;
    /** Clean name for the pantry, e.g. "Full Cream Milk 2 L". */
    normalizedName: string;
    quantity: number;
    unit: ReceiptUnit;
    /** Price of one unit (each, or per kg), null when unknown. */
    unitPrice: number | null;
    /** What the row cost; negative for a discount. Null when unreadable. */
    lineTotal: number | null;
    category: ReceiptItemCategory;
    location: ReceiptPantryLocation;
    estimatedShelfLifeDays: number | null;
    /** Purchase date + shelf life (YYYY-MM-DD), for pantry products only. */
    suggestedExpiry: string | null;
    /** False for bags, cleaning and other non-food products, fees and discounts. */
    isPantryItem: boolean;
    /** The model's confidence, lowered when the server had to repair the row. */
    confidence: ReceiptConfidence;
    flags: ReceiptItemFlag[];
    /** Existing pantry rows this product may be more of, best first (at most 3). */
    pantryMatches: ReceiptPantryMatch[];
    /** What the review starts with: more of the best match, or a new pantry row. */
    suggestedAction: ReceiptRowAction;
}

export interface ScannedReceipt {
    merchant: string | null;
    /** YYYY-MM-DD; today when the receipt shows no readable date. */
    purchaseDate: string;
    purchaseDateRead: boolean;
    /** ISO 4217 code; the household's currency (AUD by default) when not printed. */
    currency: string;
    /** The amount paid, as printed. */
    total: number | null;
    items: ScannedReceiptItem[];
}

/**
 * Do the rows add up to the total? 'balanced' within the tolerance;
 * 'mismatch' when they do not; 'incomplete' when they do not and some rows
 * have no amount; 'no_total' when no total was read.
 */
export type ReceiptReconciliationStatus = 'balanced' | 'mismatch' | 'incomplete' | 'no_total';

export interface ReceiptReconciliation {
    status: ReceiptReconciliationStatus;
    total: number | null;
    /** Sum of every row's amount that was read (discounts count negative). */
    linesTotal: number;
    /** total - linesTotal, rounded to the cent; null without a total. */
    difference: number | null;
    /** The largest difference still taken as rounding. */
    tolerance: number;
    pricedLines: number;
    unpricedLines: number;
    /** Rows that would explain the difference (read twice, or a discount read as a charge). */
    suspectItemIds: string[];
}

/** What the server had to repair in Gemini's answer, for the review's hint. */
export type ReceiptScanWarning =
    | 'response_repaired'
    | 'items_dropped'
    | 'items_truncated'
    | 'date_unreadable'
    | 'total_unreadable'
    | 'currency_assumed';

export interface ReceiptScanResponse {
    receipt: ScannedReceipt;
    reconciliation: ReceiptReconciliation;
    /** Unchecked shopping-list items the receipt seems to have bought. */
    shoppingMatches: ReceiptShoppingMatch[];
    /** The family's budget category groceries most likely belong to. */
    suggestedExpenseCategory: string;
    warnings: ReceiptScanWarning[];
    /** The Gemini model that read the receipt. */
    model: string;
}

/** A row the family approved for the pantry. */
export interface ReceiptCommitItem {
    /** The staged row's id, echoed in conflicts and results. */
    ref: string;
    name: string;
    quantity: number;
    unit: ReceiptUnit;
    category: ReceiptItemCategory;
    location: ReceiptPantryLocation;
    expiresOn?: string | null;
    lineTotal?: number | null;
    action: ReceiptRowAction;
    /** The pantry row to add to, when action is 'increment'. */
    pantryItemId?: string | null;
}

/** A product bought but not kept in the pantry: still learnt by Smart Restock. */
export interface ReceiptCommitPurchase {
    name: string;
    quantity?: number | null;
    unit?: ReceiptUnit | null;
    lineTotal?: number | null;
    category?: ReceiptItemCategory | null;
}

export interface ReceiptCommitRequest {
    merchant?: string | null;
    purchaseDate: string;
    currency?: string;
    items: ReceiptCommitItem[];
    otherPurchases?: ReceiptCommitPurchase[];
    /** Unchecked shopping-list items to tick off as bought. */
    checkShoppingItemIds?: string[];
    /** One grocery expense for the receipt (parents only); null for none. */
    expense?: { amount: number; category: string; description?: string | null } | null;
}

export interface ReceiptCommitResult {
    created: number;
    incremented: number;
    shoppingChecked: number;
    expenseId: string | null;
    historyRecorded: number;
    items: Array<{ ref: string; action: ReceiptRowAction; pantryItemId: string }>;
}

export type ReceiptCommitConflictReason = 'pantry_item_missing' | 'unit_mismatch';

/** A row the commit refused; nothing at all is written when there is one. */
export interface ReceiptCommitConflict {
    ref: string;
    reason: ReceiptCommitConflictReason;
}
