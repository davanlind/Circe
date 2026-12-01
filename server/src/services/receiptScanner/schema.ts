// Circe Receipt Scanner: what Gemini is asked for, and how its answer is
// checked.
//
// RECEIPT_RESPONSE_SCHEMA is sent as generationConfig.responseSchema (the
// OpenAPI subset Gemini enforces); the field-by-field guidance lives in its
// descriptions, so the prompt never repeats the schema. Whatever comes back is
// still never trusted: GeminiReceiptSchema (Zod) reads it leniently, field by
// field, so one unreadable value or row never loses the rest of the receipt,
// and sanitizeReceipt() fills the gaps, flags what it had to repair and drops
// what is not a row at all.

import { z } from 'zod';
import type {
    ReceiptConfidence,
    ReceiptItemCategory,
    ReceiptItemFlag,
    ReceiptPantryLocation,
    ReceiptScanWarning,
    ReceiptUnit,
    ScannedReceipt,
    ScannedReceiptItem,
} from '@openfamily/shared';
import { addDays } from '../../lib/timeZone';
import { DEFAULT_LOCATION, DEFAULT_SHELF_LIFE, RECEIPT_CATEGORIES, isDay } from '../ai/receipt';
import { RECEIPT_UNITS, toReceiptUnit } from './units';

export const RECEIPT_CONFIDENCES: readonly ReceiptConfidence[] = ['high', 'medium', 'low'];
/** The places Gemini chooses from; the pantry's 'other' is left to the family. */
export const RECEIPT_STORAGE: readonly ReceiptPantryLocation[] = ['fridge', 'freezer', 'cupboard'];
/** Rows kept from one receipt (a big Costco shop is about 80). */
export const MAX_SCANNED_ITEMS = 200;
/** Categories that are never food kept at home. */
const NON_FOOD: readonly ReceiptItemCategory[] = ['household', 'personal_care', 'pet', 'other'];

// ─── What Gemini is asked for ────────────────────────────────────────────────

const ITEM_FIELDS = [
    'rawName', 'normalizedName', 'quantity', 'unit', 'unitPrice', 'lineTotal', 'category',
    'estimatedShelfLifeDays', 'storage', 'isPantryItem', 'confidence',
] as const;
const RECEIPT_FIELDS = ['merchant', 'purchaseDate', 'currency', 'total', 'items'] as const;

export const RECEIPT_RESPONSE_SCHEMA: Record<string, unknown> = {
    type: 'OBJECT',
    properties: {
        merchant: {
            type: 'STRING',
            nullable: true,
            description: 'Store name and suburb as printed at the top, e.g. "Woolworths Carindale". null when unreadable.',
        },
        purchaseDate: {
            type: 'STRING',
            nullable: true,
            description: 'Date of purchase as YYYY-MM-DD. null when not printed or unreadable.',
        },
        currency: {
            type: 'STRING',
            nullable: true,
            description: 'ISO 4217 code of the amounts, e.g. "AUD". null when the receipt does not show it.',
        },
        total: {
            type: 'NUMBER',
            nullable: true,
            description: 'Amount paid, from the TOTAL line, before payment and change. null when unreadable.',
        },
        items: {
            type: 'ARRAY',
            description: 'Every priced row, in printed order.',
            items: {
                type: 'OBJECT',
                properties: {
                    rawName: { type: 'STRING', description: 'The row exactly as printed, e.g. "WW FC MILK 2L".' },
                    normalizedName: {
                        type: 'STRING',
                        description: 'Clean name a person would write on a pantry label: abbreviations expanded, store brand dropped, '
                            + 'other brands and pack size kept, e.g. "Full Cream Milk 2 L", "Mainland Tasty Cheese 500 g". '
                            + 'For a fee or discount, a short description such as "Bag fee" or "Price reduced".',
                    },
                    quantity: {
                        type: 'NUMBER',
                        description: 'How many were bought, or the weight for a weighed row ("0.856 kg NET @ $3.90/kg" is 0.856). 1 when not printed.',
                    },
                    unit: {
                        type: 'STRING',
                        enum: [...RECEIPT_UNITS],
                        description: 'Metric unit of quantity: "kg" for weighed produce and deli, otherwise "each" for packs counted.',
                    },
                    unitPrice: {
                        type: 'NUMBER',
                        nullable: true,
                        description: 'Price of one unit (each, or per kg) when printed; null otherwise.',
                    },
                    lineTotal: {
                        type: 'NUMBER',
                        nullable: true,
                        description: 'Amount charged for the row; negative for a discount, saving or coupon. null when unreadable.',
                    },
                    category: { type: 'STRING', enum: [...RECEIPT_CATEGORIES] },
                    estimatedShelfLifeDays: {
                        type: 'INTEGER',
                        nullable: true,
                        description: 'Realistic days from purchase until use-by in a home kitchen, e.g. fresh mince 2, milk 8, bread 5, '
                            + 'berries 4, bananas 5, eggs 28, hard cheese 30, frozen food 120, cans and dry goods 365. null for non-food rows.',
                    },
                    storage: {
                        type: 'STRING',
                        enum: [...RECEIPT_STORAGE],
                        description: 'Where it is kept at home: freezer for frozen food; fridge for chilled food; cupboard for shelf-stable food, '
                            + 'bread, bananas, potatoes, onions and anything non-food.',
                    },
                    isPantryItem: {
                        type: 'BOOLEAN',
                        description: 'true for food and drink kept at home; false for bags, cleaning and other non-food products, fees, deposits and discounts.',
                    },
                    confidence: {
                        type: 'STRING',
                        enum: [...RECEIPT_CONFIDENCES],
                        description: 'How sure the reading of this row is: low when any part was blurred, cut off or guessed.',
                    },
                },
                required: [...ITEM_FIELDS],
                propertyOrdering: [...ITEM_FIELDS],
            },
        },
    },
    required: [...RECEIPT_FIELDS],
    propertyOrdering: [...RECEIPT_FIELDS],
};

/**
 * How to read a receipt. Reading rules only: what each field holds is in the
 * schema's descriptions, which Gemini receives with the request.
 */
export function buildScannerPrompt(today: string): string {
    return [
        'You read photos and PDFs of shop receipts for a household app in Australia.',
        `Today is ${today}. Australian receipts print dates day first (03/11/26 is 3 November 2026). A date after today is a misreading.`,
        'Return every priced row as its own item, in printed order: products, container deposits, bag fees, and any discount,',
        'saving or coupon printed against a product (as a row of its own, with a negative amount).',
        'A quantity row ("2 @ $1.50", "QTY 2", "0.856 kg NET @ $3.90/kg") belongs to the product row above it and is not an item.',
        'Leave out what is not a purchase: subtotal, total, GST, rounding, payment, card, cash, change, loyalty points,',
        'savings summaries, receipt and terminal numbers. Ignore item numbers before names and tax letters or * after prices.',
        'Copy amounts exactly as printed. Never invent a row that is not printed; when a row is hard to read, give your best reading and say so in its confidence.',
    ].join('\n');
}

// ─── How the answer is read (Zod) ────────────────────────────────────────────
// Lenient on purpose: every field has a fallback (.catch), strings such as
// "$3.10" or "true" are understood, and unknown fields are stripped.

const cleanText = (max: number) => z.preprocess(
    (value) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : value),
    z.string(),
).catch('');

const nullableText = (max: number) => z.preprocess(
    (value) => {
        if (typeof value !== 'string') return value;
        const text = value.replace(/\s+/g, ' ').trim().slice(0, max);
        return text && !/^(null|n\/a|unknown|none)$/i.test(text) ? text : null;
    },
    z.string().nullable(),
).catch(null);

/** A number, also from "$3.10", "3,10", "-1.00" or "1.00-" (a discount as some tills print it). */
const looseNumber = z.preprocess((value) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const negative = /^-|^\(.*\)$|-$/.test(trimmed);
    const digits = trimmed.replace(/[^0-9.,]/g, '').replace(/,(?=\d{1,2}$)/, '.').replace(/,/g, '');
    if (!digits || !/\d/.test(digits)) return null;
    const number = Number(digits);
    return Number.isFinite(number) ? (negative ? -number : number) : null;
}, z.number().nullable()).catch(null);

const looseBoolean = z.preprocess((value) => {
    if (typeof value === 'string') {
        if (/^(true|yes|1)$/i.test(value.trim())) return true;
        if (/^(false|no|0)$/i.test(value.trim())) return false;
    }
    return value;
}, z.boolean().nullable()).catch(null);

const looseEnum = <T extends string>(values: readonly T[]) => z.preprocess(
    (value) => (typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s-]+/g, '_') : value),
    z.enum(values as unknown as [T, ...T[]]).nullable(),
).catch(null);

export const GeminiReceiptItemSchema = z.object({
    rawName: cleanText(255),
    normalizedName: cleanText(255),
    quantity: looseNumber,
    unit: z.preprocess((value) => toReceiptUnit(value), z.enum(RECEIPT_UNITS as unknown as [ReceiptUnit, ...ReceiptUnit[]]).nullable()).catch(null),
    unitPrice: looseNumber,
    lineTotal: looseNumber,
    category: looseEnum(RECEIPT_CATEGORIES),
    estimatedShelfLifeDays: looseNumber,
    storage: looseEnum(RECEIPT_STORAGE),
    isPantryItem: looseBoolean,
    confidence: looseEnum(RECEIPT_CONFIDENCES),
});

export const GeminiReceiptSchema = z.object({
    merchant: nullableText(100),
    purchaseDate: nullableText(20),
    currency: nullableText(10),
    total: looseNumber,
    // Rows are checked one by one in sanitizeReceipt: a bad row is dropped alone.
    items: z.array(z.unknown()).catch([]),
});

export type GeminiReceipt = z.infer<typeof GeminiReceiptSchema>;
export type GeminiReceiptItem = z.infer<typeof GeminiReceiptItemSchema>;

// ─── Sanitising ──────────────────────────────────────────────────────────────

export interface SanitizeContext {
    /** The family's day (YYYY-MM-DD). */
    today: string;
    /** The household's currency, used when the receipt shows none. */
    currency: string;
}

export interface SanitizedReceipt {
    receipt: ScannedReceipt;
    warnings: ReceiptScanWarning[];
}

const round2 = (value: number): number => Math.round(value * 100) / 100;
const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const MAX_AMOUNT = 100_000;

/** A price within reason, to the cent; negative only where allowed (a discount). */
const amount = (value: number | null, allowNegative: boolean): number | null => {
    if (value === null || !Number.isFinite(value) || Math.abs(value) > MAX_AMOUNT) return null;
    if (value < 0 && !allowNegative) return null;
    return round2(value);
};

/** A date as Gemini or a till may write it: YYYY-MM-DD, or day first (DD/MM/YY, DD.MM.YYYY). */
export const readReceiptDate = (value: string | null): string | null => {
    if (!value) return null;
    const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    const dayFirst = value.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
    let day: string | null = null;
    if (iso) day = `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    else if (dayFirst) {
        const year = dayFirst[3].length === 2 ? `20${dayFirst[3]}` : dayFirst[3];
        day = `${year}-${dayFirst[2].padStart(2, '0')}-${dayFirst[1].padStart(2, '0')}`;
    }
    return day && isDay(day) ? day : null;
};

const CONFIDENCE_RANK: Record<ReceiptConfidence, number> = { low: 0, medium: 1, high: 2 };
const atMost = (confidence: ReceiptConfidence, cap: ReceiptConfidence): ReceiptConfidence =>
    (CONFIDENCE_RANK[confidence] <= CONFIDENCE_RANK[cap] ? confidence : cap);

/** Quantity × unit price against the line total: a cent, or 2 % of the line, is rounding. */
const lineMathAgrees = (quantity: number, unitPrice: number, lineTotal: number): boolean =>
    Math.abs(round2(quantity * unitPrice) - lineTotal) <= Math.max(0.02, Math.abs(lineTotal) * 0.02);

/** One row, checked and completed, or null when it is not a row at all. */
export function sanitizeItem(raw: unknown, index: number, purchaseDate: string): ScannedReceiptItem | null {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const parsed = GeminiReceiptItemSchema.safeParse(raw);
    if (!parsed.success) return null;
    const item = parsed.data;
    const flags: ReceiptItemFlag[] = [];
    let confidence: ReceiptConfidence = item.confidence ?? 'medium';

    const rawName = item.rawName || item.normalizedName;
    let normalizedName = item.normalizedName;
    if (!normalizedName) {
        if (!rawName) return null;
        normalizedName = rawName;
        flags.push('name_from_raw');
        confidence = atMost(confidence, 'medium');
    }

    let quantity = item.quantity;
    if (quantity === null || quantity <= 0 || quantity > 9999) {
        quantity = 1;
        flags.push('quantity_assumed');
        confidence = atMost(confidence, 'medium');
    }
    quantity = round3(quantity);
    // A weight with no unit is a weighed row; a whole number with none, a count.
    const unit: ReceiptUnit = item.unit ?? (Number.isInteger(quantity) ? 'each' : 'kg');

    let lineTotal = amount(item.lineTotal, true);
    let unitPrice = amount(item.unitPrice, true);
    if (lineTotal === null && unitPrice !== null) {
        lineTotal = round2(quantity * unitPrice);
        flags.push('price_computed');
    } else if (lineTotal === null) {
        flags.push('price_missing');
        confidence = atMost(confidence, 'medium');
    } else if (unitPrice === null) {
        unitPrice = round2(lineTotal / quantity);
    } else if (!lineMathAgrees(quantity, unitPrice, lineTotal)) {
        flags.push('line_math');
        confidence = atMost(confidence, 'medium');
    }

    let category = item.category;
    if (!category) {
        category = 'other';
        flags.push('category_assumed');
    }

    // A discount or a refund is never put in the pantry.
    const credit = lineTotal !== null && lineTotal < 0;
    const isPantryItem = credit ? false : item.isPantryItem ?? !NON_FOOD.includes(category);

    let estimatedShelfLifeDays: number | null = null;
    if (isPantryItem) {
        const given = item.estimatedShelfLifeDays;
        if (given !== null && given > 0) estimatedShelfLifeDays = Math.min(3650, Math.round(given));
        else {
            estimatedShelfLifeDays = DEFAULT_SHELF_LIFE[category] ?? null;
            flags.push('shelf_life_assumed');
        }
    }

    return {
        id: `i${index + 1}`,
        rawName: rawName || normalizedName,
        normalizedName,
        quantity,
        unit,
        unitPrice,
        lineTotal,
        category,
        location: item.storage ?? DEFAULT_LOCATION[category],
        estimatedShelfLifeDays,
        suggestedExpiry: isPantryItem && estimatedShelfLifeDays ? addDays(purchaseDate, estimatedShelfLifeDays) : null,
        isPantryItem,
        confidence,
        flags,
        pantryMatches: [],
        suggestedAction: 'create',
    };
}

/**
 * Gemini's answer (already parsed from JSON), checked field by field. A
 * missing, impossible or future date becomes today; a date more than two years
 * old is taken for a misread one. Rows are numbered after the ones dropped, so
 * ids are always i1..iN.
 */
export function sanitizeReceipt(raw: unknown, context: SanitizeContext): SanitizedReceipt {
    const warnings = new Set<ReceiptScanWarning>();
    const parsed = GeminiReceiptSchema.safeParse(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
    const data: GeminiReceipt = parsed.success ? parsed.data : { merchant: null, purchaseDate: null, currency: null, total: null, items: [] };

    const readDate = readReceiptDate(data.purchaseDate);
    const dateOk = readDate !== null && readDate <= addDays(context.today, 1) && readDate >= addDays(context.today, -730);
    const purchaseDate = dateOk ? readDate : context.today;
    if (!dateOk) warnings.add('date_unreadable');

    let currency = context.currency;
    if (data.currency) {
        const code = data.currency.toUpperCase();
        if (/^[A-Z]{3}$/.test(code)) currency = code;
        // A bare dollar sign (or A$) says nothing new: the household's currency.
        else if (!/^(?:A|AU)?\$$/.test(code)) warnings.add('currency_assumed');
    }

    const total = amount(data.total, false);
    if (total === null || total === 0) warnings.add('total_unreadable');

    if (data.items.length > MAX_SCANNED_ITEMS) warnings.add('items_truncated');
    const items: ScannedReceiptItem[] = [];
    for (const entry of data.items.slice(0, MAX_SCANNED_ITEMS)) {
        const item = sanitizeItem(entry, items.length, purchaseDate);
        if (item) items.push(item);
        else warnings.add('items_dropped');
    }

    return {
        receipt: {
            merchant: data.merchant,
            purchaseDate,
            purchaseDateRead: dateOk,
            currency,
            total: total && total > 0 ? total : null,
            items,
        },
        warnings: [...warnings],
    };
}
