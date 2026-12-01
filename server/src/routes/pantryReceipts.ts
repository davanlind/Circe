import express, { Router, type Response as ExpressResponse } from 'express';
import type {
    ReceiptApplyResult,
    ReceiptScanResult,
    ReceiptShoppingMatch,
} from '@openfamily/shared';
import { query, withTransaction } from '../db';
import { authMiddleware, AuthRequest, isParentAccount } from '../middleware/auth';
import { broadcast } from '../lib/broadcaster';
import { dayInZone, familyTimeZone, instantInZone } from '../lib/timeZone';
import { matchItems, normaliseItemName } from '../lib/itemNames';
import { recordPurchases, type PurchaseInput } from '../lib/restock';
import { AiError } from '../services/ai';
import {
    MAX_RECEIPT_BYTES,
    RECEIPT_CATEGORIES,
    isDay,
    readReceipt,
    resolveReceiptAi,
    sniffReceiptFile,
} from '../services/ai/receipt';
import { getFamilyCategories } from './categories';
import { PANTRY_LOCATIONS } from './pantry';
import logger from '../lib/logger';

// Circe: AI receipt OCR, the 3-in-1 sync. A receipt photo or PDF is read by
// Gemini (services/ai/receipt) into a preview the family checks and edits;
// once confirmed, one transaction puts the products in the pantry, ticks the
// matching shopping items off, adds one budget expense for the total, and
// records each purchase for Smart Restock (lib/restock).
//
//   POST /api/pantry/receipts/scan   multipart, field "receipt": the file
//   POST /api/pantry/receipts/apply  JSON, the confirmed ReceiptApplyRequest

const router = Router();
router.use(authMiddleware);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ITEMS = 200;

class Refused extends Error {
    constructor(message: string, readonly status = 400) {
        super(message);
    }
}

// The file is buffered only here, after the sign-in check above, and never
// stored: it goes to Gemini and is dropped with the request.
const multipartBody = express.raw({ type: 'multipart/form-data', limit: MAX_RECEIPT_BYTES + 64 * 1024 });

/** The uploaded file of a multipart request, parsed with the runtime's own FormData. */
const uploadedFile = async (req: AuthRequest): Promise<Buffer> => {
    const contentType = String(req.headers['content-type'] ?? '');
    if (!contentType.startsWith('multipart/form-data') || !Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw new Refused('send the receipt as multipart/form-data, in a field named "receipt"');
    }
    let form: FormData;
    try {
        form = await new Response(req.body, { headers: { 'content-type': contentType } }).formData();
    } catch {
        throw new Refused('the upload could not be read');
    }
    const file = form.get('receipt') ?? form.get('file');
    if (!file || typeof file === 'string') {
        throw new Refused('send the receipt as multipart/form-data, in a field named "receipt"');
    }
    const data = Buffer.from(await file.arrayBuffer());
    if (data.length === 0) throw new Refused('the receipt file is empty');
    if (data.length > MAX_RECEIPT_BYTES) throw new Refused('receipt_too_large', 413);
    return data;
};

/** The family's budget category groceries most likely go under. */
const groceryCategory = (categories: readonly string[]): string =>
    categories.find((category) => /^(alimentation|groceries|grocery|food|courses)$/i.test(category.trim()))
    ?? categories.find((category) => /grocer|food|aliment|course|supermarket/i.test(category))
    ?? categories[0]
    ?? 'Alimentation';

const sendError = (res: ExpressResponse, error: unknown, context: string) => {
    if (error instanceof Refused) return res.status(error.status).json({ success: false, error: error.message });
    if (error instanceof AiError) {
        logger.warn('receipts.ai_failed', { context, code: error.code, reason: error.message });
        return res.status(502).json({ success: false, error: error.code, message: error.message });
    }
    logger.error(`receipts.${context}_error`, { error: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ success: false, error: 'Internal server error' });
};

router.post('/scan', multipartBody, async (req: AuthRequest, res) => {
    try {
        const data = await uploadedFile(req);
        const mimeType = sniffReceiptFile(data);
        if (!mimeType) throw new Refused('unsupported_file', 415);

        const ai = await resolveReceiptAi(req.userId!);
        if (!ai) {
            return res.status(400).json({ success: false, error: 'RECEIPT_AI_NOT_CONFIGURED' });
        }

        const zone = await familyTimeZone(req.userId!);
        const today = dayInZone(new Date(), zone);
        const receipt = await readReceipt(ai, { mimeType, data }, today);

        const [shopping, categories] = await Promise.all([
            query('SELECT id, name FROM shopping_items WHERE user_id = $1 AND is_checked = false', [req.userId]),
            getFamilyCategories(req.userId!),
        ]);
        const shoppingMatches: ReceiptShoppingMatch[] = matchItems(
            receipt.lines,
            shopping.rows as Array<{ id: string; name: string }>,
            (line) => [line.genericName, line.name],
            (item) => item.name,
        ).map(({ candidate, target, score }) => ({
            shoppingItemId: target.id,
            shoppingItemName: target.name,
            lineId: candidate.id,
            lineName: candidate.name,
            score,
        }));

        const result: ReceiptScanResult = {
            ...receipt,
            currency: 'AUD',
            shoppingMatches,
            suggestedBudgetCategory: groceryCategory(categories.budget),
            model: ai.settings.model,
        };
        logger.info('receipts.scanned', { lines: receipt.lines.length, matches: shoppingMatches.length, keySource: ai.keySource, model: ai.settings.model });
        return res.json({ success: true, data: result });
    } catch (error) {
        return sendError(res, error, 'scan');
    }
});

// ─── Apply ───────────────────────────────────────────────────────────────────

const text = (value: unknown, max: number): string | null => {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') throw new Refused('a text field holds something else');
    const trimmed = value.trim();
    if (trimmed.length > max) throw new Refused(`a text field is longer than ${max} characters`);
    return trimmed || null;
};

const number = (value: unknown, max: number, what: string): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const parsed = typeof value === 'string' ? Number(value.replace(',', '.')) : value;
    if (typeof parsed !== 'number' || !Number.isFinite(parsed) || parsed < 0 || parsed > max) {
        throw new Refused(`${what} must be a number from 0 to ${max}`);
    }
    return parsed;
};

const category = (value: unknown): string | null =>
    ((RECEIPT_CATEGORIES as readonly unknown[]).includes(value) ? (value as string) : null);

interface PantryLine {
    name: string;
    genericName: string | null;
    quantity: number | null;
    unit: string | null;
    location: string;
    useByDate: string | null;
    linePrice: number | null;
    category: string | null;
}

const readPantryLine = (raw: unknown): PantryLine => {
    if (!raw || typeof raw !== 'object') throw new Refused('each pantry item is an object');
    const item = raw as Record<string, unknown>;
    const name = text(item.name, 255);
    if (!name) throw new Refused('each pantry item needs a name');
    const location = item.location ?? 'cupboard';
    if (!(PANTRY_LOCATIONS as readonly unknown[]).includes(location)) {
        throw new Refused(`location is one of: ${PANTRY_LOCATIONS.join(', ')}`);
    }
    const useBy = item.useByDate === '' ? null : item.useByDate ?? null;
    if (useBy !== null && !isDay(useBy)) throw new Refused('useByDate is a day, as YYYY-MM-DD');
    return {
        name,
        genericName: text(item.genericName, 120),
        quantity: number(item.quantity, 99999, 'quantity'),
        unit: text(item.unit, 50),
        location: location as string,
        useByDate: useBy as string | null,
        linePrice: number(item.linePrice, 100000, 'linePrice'),
        category: category(item.category),
    };
};

const readOtherPurchase = (raw: unknown): PurchaseInput => {
    if (!raw || typeof raw !== 'object') throw new Refused('each other purchase is an object');
    const item = raw as Record<string, unknown>;
    const name = text(item.name, 255);
    if (!name) throw new Refused('each other purchase needs a name');
    const quantity = number(item.quantity, 99999, 'quantity');
    const linePrice = number(item.linePrice, 100000, 'linePrice');
    return {
        name,
        genericName: text(item.genericName, 120),
        quantity,
        unitPrice: linePrice !== null && quantity ? Math.round((linePrice / quantity) * 100) / 100 : linePrice,
        category: category(item.category),
    };
};

interface PantryRow {
    id: string;
    name: string;
    quantity: string | null;
    location: string;
    expires_on: string | null;
}

router.post('/apply', async (req: AuthRequest, res) => {
    try {
        const body = (req.body ?? {}) as Record<string, unknown>;
        const zone = await familyTimeZone(req.userId!);
        const purchaseDate = body.purchaseDate === undefined || body.purchaseDate === '' ? dayInZone(new Date(), zone) : body.purchaseDate;
        if (!isDay(purchaseDate)) throw new Refused('purchaseDate is a day, as YYYY-MM-DD');
        const store = text(body.store, 100);
        const total = number(body.total, 100000, 'total');

        const pantryRaw = body.pantryItems ?? [];
        const otherRaw = body.otherPurchases ?? [];
        const checkRaw = body.checkShoppingItemIds ?? [];
        if (!Array.isArray(pantryRaw) || !Array.isArray(otherRaw) || !Array.isArray(checkRaw)) {
            throw new Refused('pantryItems, otherPurchases and checkShoppingItemIds are lists');
        }
        if (pantryRaw.length + otherRaw.length > MAX_ITEMS || checkRaw.length > MAX_ITEMS) {
            throw new Refused(`at most ${MAX_ITEMS} items in one receipt`);
        }
        const pantryLines = pantryRaw.map(readPantryLine);
        const otherPurchases = otherRaw.map(readOtherPurchase);
        if (!checkRaw.every((id) => typeof id === 'string' && UUID.test(id))) {
            throw new Refused('checkShoppingItemIds holds shopping item ids');
        }
        const checkIds = [...new Set(checkRaw as string[])];

        // One expense for the receipt: the Budget is for parents only, as on its page.
        const budgetRaw = body.budget && typeof body.budget === 'object' ? body.budget as Record<string, unknown> : null;
        let budget: { category: string; amount: number; description: string } | null = null;
        if (budgetRaw && budgetRaw.enabled === true) {
            if (!(await isParentAccount(req.actualUserId))) throw new Refused('Action réservée aux parents.', 403);
            const budgetCategory = text(budgetRaw.category, 50);
            if (!budgetCategory) throw new Refused('budget.category is required');
            const amount = number(budgetRaw.amount ?? total, 100000, 'budget.amount');
            if (!amount || amount <= 0) throw new Refused('budget.amount (or total) must be more than 0');
            budget = {
                category: budgetCategory,
                amount: Math.round(amount * 100) / 100,
                description: text(budgetRaw.description, 255) ?? (store ? `${store} receipt` : 'Supermarket receipt'),
            };
        }

        if (pantryLines.length === 0 && otherPurchases.length === 0 && checkIds.length === 0 && !budget) {
            throw new Refused('nothing to apply');
        }

        const occurredAt = instantInZone(`${purchaseDate}T12:00:00`, zone);
        const result = await withTransaction(async (tx): Promise<ReceiptApplyResult> => {
            // (a) The pantry. A product already there in the same place is
            // topped up when it has no date (rice, tins) or had run out;
            // otherwise the new pack gets a row of its own, with its own date,
            // so the older one is still eaten first.
            const existing = (await tx.query(
                'SELECT id, name, quantity, location, expires_on FROM pantry_items WHERE user_id = $1 FOR UPDATE',
                [req.userId],
            )).rows as PantryRow[];
            let pantryAdded = 0;
            let pantryRestocked = 0;
            for (const line of pantryLines) {
                const key = normaliseItemName(line.name);
                const same = existing.find((row) => row.location === line.location && normaliseItemName(row.name) === key);
                const held = same?.quantity === null || same?.quantity === undefined ? null : Number(same.quantity);
                const canTopUp = same && ((same.expires_on === null && line.useByDate === null) || held === null || held <= 0);
                if (same && canTopUp) {
                    const quantity = line.quantity === null ? held : (held && held > 0 ? held : 0) + line.quantity;
                    await tx.query(
                        `UPDATE pantry_items SET quantity = $1, expires_on = COALESCE($2::date, expires_on), updated_at = CURRENT_TIMESTAMP
                         WHERE id = $3 AND user_id = $4`,
                        [quantity, line.useByDate, same.id, req.userId],
                    );
                    same.quantity = quantity === null ? null : String(quantity);
                    if (line.useByDate) same.expires_on = line.useByDate;
                    pantryRestocked += 1;
                } else {
                    const inserted = await tx.query(
                        `INSERT INTO pantry_items (user_id, name, quantity, unit, location, expires_on)
                         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, name, quantity, location, expires_on`,
                        [req.userId, line.name, line.quantity, line.unit, line.location, line.useByDate],
                    );
                    existing.push(inserted.rows[0] as PantryRow);
                    pantryAdded += 1;
                }
            }

            // (b) The shopping list: the items the family ticked in the review.
            let shoppingChecked = 0;
            if (checkIds.length > 0) {
                const checked = await tx.query(
                    `UPDATE shopping_items SET is_checked = true
                     WHERE user_id = $1 AND id = ANY($2::uuid[]) AND is_checked = false RETURNING id`,
                    [req.userId, checkIds],
                );
                shoppingChecked = checked.rows.length;
            }

            // (c) The budget: one expense for the whole receipt.
            let budgetEntryId: string | null = null;
            if (budget) {
                const entry = await tx.query(
                    `INSERT INTO budget_entries (user_id, category, amount, description, date, is_expense, assigned_to)
                     VALUES ($1, $2, $3, $4, $5::date, true, NULL) RETURNING id`,
                    [req.userId, budget.category, budget.amount, budget.description, purchaseDate],
                );
                budgetEntryId = entry.rows[0].id as string;
            }

            // (d) Smart Restock: every line bought, in the pantry or not.
            const purchases: PurchaseInput[] = [
                ...pantryLines.map((line) => ({
                    name: line.name,
                    genericName: line.genericName,
                    category: line.category,
                    location: line.location,
                    quantity: line.quantity,
                    unit: line.unit,
                    unitPrice: line.linePrice !== null && line.quantity ? Math.round((line.linePrice / line.quantity) * 100) / 100 : line.linePrice,
                    store,
                })),
                ...otherPurchases.map((purchase) => ({ ...purchase, store })),
            ];
            const historyRecorded = await recordPurchases(tx.query, req.userId!, req.actualUserId, 'receipt', purchases, { occurredAt });

            tx.afterCommit(() => {
                if (pantryLines.length > 0) broadcast(req.userId!, { type: 'update', entity: 'pantry', action: 'updated' });
                if (shoppingChecked > 0) broadcast(req.userId!, { type: 'update', entity: 'shopping', action: 'updated' });
                if (budgetEntryId) broadcast(req.userId!, { type: 'update', entity: 'budget', action: 'created' });
                if (historyRecorded > 0 && pantryLines.length === 0) broadcast(req.userId!, { type: 'update', entity: 'pantry', action: 'updated' });
            });

            return { pantryAdded, pantryRestocked, shoppingChecked, budgetEntryId, historyRecorded };
        });

        logger.info('receipts.applied', { ...result, budgetEntryId: Boolean(result.budgetEntryId) });
        return res.json({ success: true, data: result });
    } catch (error) {
        return sendError(res, error, 'apply');
    }
});

export default router;
