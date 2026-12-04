// Circe: reading a supermarket receipt with Gemini (structured output).
//
// A photo or PDF of a receipt goes to Gemini with a strict JSON schema; what
// comes back is never trusted: validateReceipt() checks every field, fills
// what is missing (the use-by date from the category when the model gives no
// shelf life) and drops what is not a product line.
//
// The model is GEMINI_RECEIPT_MODEL (default gemini-3.5-flash-lite). The key
// is GEMINI_API_KEY from the server's environment or, without it, the Gemini
// key the family saved for the AI assistant in Settings. It never leaves the
// server.

import type {
    ReceiptItemCategory,
    ReceiptLine,
    ReceiptStorageLocation,
    ReceiptStoreChain,
} from '@openfamily/shared';
import { query } from '../../db';
import { decryptCredentials } from '../../utils/crypto';
import { addDays } from '../../lib/timeZone';
import { AiError, type AiSettings } from './index';
import { geminiCompleteWithFiles, type GeminiInlineFile } from './gemini';

export const DEFAULT_RECEIPT_MODEL = 'gemini-3.5-flash-lite';
/** Reading a long receipt photo takes longer than a text completion. */
export const RECEIPT_TIMEOUT_MS = 90_000;
/** The largest receipt file accepted (a phone photo is 2 to 8 MB). */
export const MAX_RECEIPT_BYTES = 15 * 1024 * 1024;
const MAX_LINES = 150;

export const RECEIPT_CHAINS: readonly ReceiptStoreChain[] = ['woolworths', 'coles', 'aldi', 'iga', 'costco', 'other'];
export const RECEIPT_LOCATIONS: readonly ReceiptStorageLocation[] = ['fridge', 'freezer', 'cupboard'];
export const RECEIPT_CATEGORIES: readonly ReceiptItemCategory[] = [
    'produce', 'meat_seafood', 'dairy_eggs', 'bakery', 'deli', 'frozen', 'pantry_staple',
    'snacks', 'drinks', 'household', 'personal_care', 'baby', 'pet', 'other',
];

/** Shelf life when the model gives none, by category (days from purchase). */
export const DEFAULT_SHELF_LIFE: Partial<Record<ReceiptItemCategory, number>> = {
    produce: 7,
    meat_seafood: 3,
    dairy_eggs: 10,
    bakery: 5,
    deli: 7,
    frozen: 120,
    pantry_staple: 365,
    snacks: 90,
    drinks: 180,
    baby: 180,
    pet: 180,
};

export const DEFAULT_LOCATION: Record<ReceiptItemCategory, ReceiptStorageLocation> = {
    produce: 'fridge',
    meat_seafood: 'fridge',
    dairy_eggs: 'fridge',
    bakery: 'cupboard',
    deli: 'fridge',
    frozen: 'freezer',
    pantry_staple: 'cupboard',
    snacks: 'cupboard',
    drinks: 'cupboard',
    household: 'cupboard',
    personal_care: 'cupboard',
    baby: 'cupboard',
    pet: 'cupboard',
    other: 'cupboard',
};

// ─── Schema and prompt ───────────────────────────────────────────────────────
// Same conventions as services/ai/assistant.ts: every property required,
// additionalProperties:false, "not applicable" said with '' or 0, so the
// structured output is strict and identical on every run.

export const RECEIPT_SCHEMA: Record<string, unknown> = {
    type: 'object',
    additionalProperties: false,
    required: ['storeName', 'storeChain', 'purchaseDate', 'total', 'items'],
    properties: {
        storeName: { type: 'string', description: 'Store name and suburb as printed, e.g. "Woolworths Carindale"; "" if unreadable.' },
        storeChain: { type: 'string', enum: [...RECEIPT_CHAINS] },
        purchaseDate: { type: 'string', description: 'Purchase date as YYYY-MM-DD; "" if not printed or unreadable.' },
        total: { type: 'number', description: 'Total paid in AUD, as printed on the TOTAL line; 0 if unreadable.' },
        items: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: [
                    'rawText', 'name', 'genericName', 'quantity', 'unit', 'linePrice',
                    'category', 'isPantryItem', 'location', 'shelfLifeDays',
                ],
                properties: {
                    rawText: { type: 'string', description: 'The product line exactly as printed.' },
                    name: { type: 'string', description: 'Clean, human-readable product name with brand and pack size.' },
                    genericName: { type: 'string', description: 'What the product is in 1 to 3 lower-case singular words, e.g. "milk", "banana", "chicken breast".' },
                    quantity: { type: 'number', description: 'Units bought, or the weight in kg for weighed items.' },
                    unit: { type: 'string', enum: ['', 'kg'], description: '"kg" for weighed items, "" for counted items.' },
                    linePrice: { type: 'number', description: 'Price paid for the line in AUD after line discounts.' },
                    category: { type: 'string', enum: [...RECEIPT_CATEGORIES] },
                    isPantryItem: { type: 'boolean', description: 'true for food and drink kept at home; false for non-food household items.' },
                    location: { type: 'string', enum: [...RECEIPT_LOCATIONS] },
                    shelfLifeDays: { type: 'integer', description: 'Realistic days from purchase until use-by; 0 for non-food.' },
                },
            },
        },
    },
};

export function buildReceiptPrompt(today: string): string {
    return [
        'You read Australian supermarket receipts (Woolworths, Coles, Aldi, IGA, Costco and others) for a household pantry app.',
        `Today is ${today}. Australian receipts print dates day first (DD/MM/YY or DD/MM/YYYY): 03/11/26 is 2026-11-03. Never return a date after today.`,
        '',
        'Return one entry in "items" for every PRODUCT bought, in receipt order:',
        '- Expand abbreviations into a clean name a person would write, keeping brand and pack size: "WW FC MILK 2L" -> "Woolworths Full Cream Milk 2 L", "CC BABY SPINACH 120G" -> "Coles Baby Spinach 120 g", "MAINLAND TASTY BLK 500G" -> "Mainland Tasty Cheese Block 500 g".',
        '- genericName is what the product is, short, lower case and singular, without brand or size: "milk", "baby spinach", "cheese", "banana", "chicken thigh".',
        '- Quantity lines ("2 @ $1.50", "QTY 2", "2 x 1.50") belong to the product line above them: set quantity and keep linePrice as the total for the line.',
        '- Weighed produce ("0.856 kg NET @ $3.90/kg"): quantity is the weight, unit "kg".',
        '- A discount, "PRICE REDUCED", "SPECIAL", Costco "TPD" or instant saving printed under a product lowers that product\'s linePrice; it is not an item. A container deposit (CDS 10c) adds to the drink above it.',
        '- Costco prints an item number before the name and Aldi or Coles may print a tax letter or * after the price: ignore those markers.',
        '- Skip every row that is not a product: SUBTOTAL, TOTAL, GST, "TOTAL INCLUDES GST", rounding, EFTPOS, card, cash, change, savings summaries, Everyday Rewards, Flybuys, member points, promotional savings totals, receipt and terminal numbers, reusable or plastic bag fees.',
        '',
        'For each product:',
        '- category: produce, meat_seafood, dairy_eggs, bakery, deli, frozen, pantry_staple (rice, pasta, flour, cans, sauces, spreads, cereal, oil), snacks, drinks, household (cleaning, paper, laundry), personal_care, baby, pet or other.',
        '- isPantryItem: true for food and drink kept at home; false for household, personal care, pet, gift cards and other non-food.',
        '- location: freezer for frozen food; fridge for chilled dairy, meat, seafood, deli, eggs, berries, leafy greens and most cut produce; cupboard for shelf-stable food, bread, bananas, potatoes, onions, and anything non-food.',
        '- shelfLifeDays: a realistic use-by from the purchase day in a home kitchen, for example fresh mince or chicken 2, fish 2, other fresh meat 3, milk 8, bread 5, berries 4, leafy greens 5, bananas 5, tomatoes 7, apples 21, potatoes 30, eggs 28, yoghurt 14, hard cheese 30, deli meat 7, frozen food 120, crisps and biscuits 90, cans, rice, pasta and dry goods 365. 0 for non-food.',
        '',
        'storeChain is one of woolworths, coles, aldi, iga, costco, other. total is the amount paid on the TOTAL line in AUD. Use "" or 0 when something cannot be read. Do not invent products that are not printed.',
    ].join('\n');
}

// ─── Validation ──────────────────────────────────────────────────────────────

export interface ValidatedReceipt {
    store: { name: string | null; chain: ReceiptStoreChain };
    purchaseDate: string;
    purchaseDateRead: boolean;
    total: number | null;
    lines: ReceiptLine[];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (value: unknown): value is string => {
    if (typeof value !== 'string' || !DAY.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const text = (value: unknown, max: number): string =>
    (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

const money = (value: unknown): number | null => {
    const number = typeof value === 'string' ? Number(value) : value;
    if (typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > 100_000) return null;
    return Math.round(number * 100) / 100;
};

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
    (allowed as readonly unknown[]).includes(value) ? (value as T) : fallback;

/**
 * The model's answer, checked field by field. `today` is the family's day:
 * a missing, impossible or future date becomes today, and a date more than
 * two years old is taken for a misread one.
 */
export function validateReceipt(raw: Record<string, unknown>, today: string): ValidatedReceipt {
    const readDate = text(raw.purchaseDate, 10);
    const dateOk = isDay(readDate) && readDate <= addDays(today, 1) && readDate >= addDays(today, -730);
    const purchaseDate = dateOk ? readDate : today;

    const items = Array.isArray(raw.items) ? raw.items.slice(0, MAX_LINES) : [];
    const lines: ReceiptLine[] = [];
    for (const entry of items) {
        if (!entry || typeof entry !== 'object') continue;
        const item = entry as Record<string, unknown>;
        const rawText = text(item.rawText, 255);
        const name = text(item.name, 255) || rawText;
        if (!name) continue;
        const category = oneOf(item.category, RECEIPT_CATEGORIES, 'other');
        const quantityValue = typeof item.quantity === 'number' && Number.isFinite(item.quantity) ? item.quantity : 1;
        const quantity = Math.min(9999, Math.max(0.001, Math.round(quantityValue * 1000) / 1000));
        const unit = item.unit === 'kg' ? 'kg' : null;
        const isPantryItem = typeof item.isPantryItem === 'boolean' ? item.isPantryItem : !['household', 'personal_care', 'pet', 'other'].includes(category);
        const location = oneOf(item.location, RECEIPT_LOCATIONS, DEFAULT_LOCATION[category]);
        const shelf = typeof item.shelfLifeDays === 'number' && Number.isFinite(item.shelfLifeDays) && item.shelfLifeDays > 0
            ? Math.min(3650, Math.round(item.shelfLifeDays))
            : DEFAULT_SHELF_LIFE[category] ?? null;
        lines.push({
            id: `l${lines.length + 1}`,
            rawText: rawText || name,
            name,
            genericName: text(item.genericName, 120).toLowerCase() || name.toLowerCase(),
            quantity,
            unit,
            linePrice: money(item.linePrice),
            category,
            isPantryItem,
            location,
            useByDate: isPantryItem && shelf ? addDays(purchaseDate, shelf) : null,
        });
    }

    const storeName = text(raw.storeName, 100);
    const total = money(raw.total);
    return {
        store: { name: storeName || null, chain: oneOf(raw.storeChain, RECEIPT_CHAINS, 'other') },
        purchaseDate,
        purchaseDateRead: dateOk,
        total: total && total > 0 ? total : null,
        lines,
    };
}

// ─── Files ───────────────────────────────────────────────────────────────────

/**
 * What a file really is, from its first bytes (never from the name or the
 * type the browser claimed): one of the formats Gemini reads, or null.
 */
export function sniffReceiptFile(data: Buffer): string | null {
    if (data.length < 12) return null;
    if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg';
    if (data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
    if (data.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
    if (data.toString('latin1', 4, 8) === 'ftyp') {
        const brand = data.toString('latin1', 8, 12);
        if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(brand)) return 'image/heic';
        if (['mif1', 'msf1', 'heif'].includes(brand)) return 'image/heif';
    }
    return null;
}

// ─── Settings ────────────────────────────────────────────────────────────────

export interface ReceiptAi {
    settings: AiSettings;
    /** Where the key came from: the server's environment, or the family's AI settings. */
    keySource: 'env' | 'family';
}

/** The Gemini key and model to read receipts with, or null when there is no key. */
export async function resolveReceiptAi(familyId: string): Promise<ReceiptAi | null> {
    return resolveGeminiAi(familyId, process.env.GEMINI_RECEIPT_MODEL?.trim() || DEFAULT_RECEIPT_MODEL);
}

/**
 * Gemini settings for a Circe feature (receipts, beach discovery): the
 * server's GEMINI_API_KEY, else the family's saved Gemini key; null without one.
 */
export async function resolveGeminiAi(familyId: string, model: string): Promise<ReceiptAi | null> {
    const envKey = process.env.GEMINI_API_KEY?.trim();
    if (envKey) {
        return { settings: { provider: 'gemini', base_url: null, api_key: envKey, model }, keySource: 'env' };
    }
    const saved = await query(
        `SELECT encrypted_api_key FROM ai_settings
         WHERE user_id = $1 AND provider = 'gemini' AND enabled = true AND encrypted_api_key IS NOT NULL`,
        [familyId],
    );
    const encrypted = saved.rows[0]?.encrypted_api_key as string | undefined;
    if (!encrypted) return null;
    let apiKey: string | null = null;
    try {
        apiKey = decryptCredentials(encrypted).api_key ?? null;
    } catch {
        apiKey = null;
    }
    if (!apiKey) return null;
    return { settings: { provider: 'gemini', base_url: null, api_key: apiKey, model }, keySource: 'family' };
}

/**
 * The Assistant model saved on the AI assistant card, when its provider is
 * Google Gemini and the assistant is on (the same rule as the saved key);
 * null otherwise. Cast a Spell follows it unless GEMINI_SPELL_MODEL is set.
 */
export async function assistantGeminiModel(familyId: string): Promise<string | null> {
    const saved = await query(
        `SELECT model FROM ai_settings WHERE user_id = $1 AND provider = 'gemini' AND enabled = true`,
        [familyId],
    );
    const model = typeof saved.rows[0]?.model === 'string' ? (saved.rows[0].model as string).trim() : '';
    return model || null;
}

// ─── Reading ─────────────────────────────────────────────────────────────────

type ReceiptReader = (file: GeminiInlineFile, prompt: { system: string; user: string; jsonSchema: Record<string, unknown> }, settings: AiSettings) => Promise<Record<string, unknown>>;

let readerForTests: ReceiptReader | null = null;

/** Tests answer in Gemini's place; null restores the real call. */
export const setReceiptReaderForTests = (reader: ReceiptReader | null): void => {
    readerForTests = reader;
};

/** Sends the receipt to Gemini and returns its checked reading. */
export async function readReceipt(ai: ReceiptAi, file: GeminiInlineFile, today: string): Promise<ValidatedReceipt> {
    const prompt = {
        system: buildReceiptPrompt(today),
        user: 'Read this receipt and return the JSON object described.',
        jsonSchema: RECEIPT_SCHEMA,
        timeoutMs: RECEIPT_TIMEOUT_MS,
    };
    const raw = readerForTests
        ? await readerForTests(file, prompt, ai.settings)
        : (await geminiCompleteWithFiles(ai.settings, prompt, [file])).data;
    if (!raw || typeof raw !== 'object') {
        throw new AiError('AI_INVALID_RESPONSE', 'Gemini returned no receipt');
    }
    return validateReceipt(raw, today);
}
