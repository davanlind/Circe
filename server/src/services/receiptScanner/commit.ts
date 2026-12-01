// Circe Receipt Scanner: "Confirm & Commit". The rows the family approved go
// into the pantry (more of an existing row, or a new one), the chosen
// shopping items are ticked off, one grocery expense is added when asked, and
// every purchase teaches Smart Restock, all in one transaction: either all of
// it is saved or none of it.

import { z } from 'zod';
import type {
    ReceiptCommitConflict,
    ReceiptCommitItem,
    ReceiptCommitRequest,
    ReceiptCommitResult,
    ReceiptItemCategory,
    ReceiptPantryLocation,
    ReceiptUnit,
} from '@openfamily/shared';
import type { Transaction } from '../../db';
import { recordPurchases, type PurchaseInput } from '../../lib/restock';
import { RECEIPT_CATEGORIES, isDay } from '../ai/receipt';
import type { PantryRowLite } from './pantryMatch';
import { convertQuantity, pantryUnitOf, RECEIPT_UNITS } from './units';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_COMMIT_ITEMS = 200;
const LOCATIONS = ['fridge', 'freezer', 'cupboard', 'other'] as const satisfies readonly ReceiptPantryLocation[];

// ─── The request (Zod) ───────────────────────────────────────────────────────
// Strict where the database is concerned: a wrong value is refused with the
// path of the field, never stored half-right.

const day = z.string().refine(isDay, { error: 'a day, as YYYY-MM-DD' });
const name = (max: number) => z.string().trim().min(1).max(max);
const units = z.enum(RECEIPT_UNITS as unknown as [ReceiptUnit, ...ReceiptUnit[]]);
const categories = z.enum(RECEIPT_CATEGORIES as unknown as [ReceiptItemCategory, ...ReceiptItemCategory[]]);
const signedAmount = z.number().min(-100_000).max(100_000);

const CommitItemSchema = z.object({
    ref: z.string().trim().min(1).max(40),
    name: name(255),
    quantity: z.number().positive().max(99_999),
    unit: units,
    category: categories,
    location: z.enum(LOCATIONS),
    expiresOn: day.nullable().optional(),
    lineTotal: signedAmount.nullable().optional(),
    action: z.enum(['create', 'increment']),
    pantryItemId: z.string().regex(UUID).nullable().optional(),
}).refine((item) => item.action === 'create' || Boolean(item.pantryItemId), {
    error: 'pantryItemId is required to add to an existing pantry item',
    path: ['pantryItemId'],
});

const CommitPurchaseSchema = z.object({
    name: name(255),
    quantity: z.number().positive().max(99_999).nullable().optional(),
    unit: units.nullable().optional(),
    lineTotal: signedAmount.nullable().optional(),
    category: categories.nullable().optional(),
});

export const ReceiptCommitSchema = z.object({
    merchant: z.string().trim().max(100).nullable().optional(),
    purchaseDate: day,
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    items: z.array(CommitItemSchema).max(MAX_COMMIT_ITEMS),
    otherPurchases: z.array(CommitPurchaseSchema).max(MAX_COMMIT_ITEMS).optional(),
    checkShoppingItemIds: z.array(z.string().regex(UUID)).max(MAX_COMMIT_ITEMS).optional(),
    expense: z.object({
        amount: z.number().positive().max(100_000),
        category: name(50),
        description: z.string().trim().max(255).nullable().optional(),
    }).nullable().optional(),
}).refine((body) => new Set(body.items.map((item) => item.ref)).size === body.items.length, {
    error: 'each item has its own ref',
    path: ['items'],
});

export type ParsedCommitRequest = z.infer<typeof ReceiptCommitSchema>;

// The Zod type and the shared wire type must stay the same contract.
type Assert<T extends true> = T;
export type CommitContractHolds = Assert<ParsedCommitRequest extends ReceiptCommitRequest ? true : false>;

export interface CommitValidationIssue {
    path: string;
    message: string;
}

/** The request, checked, or the list of what is wrong with it. */
export function parseCommitRequest(body: unknown):
    | { ok: true; request: ParsedCommitRequest }
    | { ok: false; issues: CommitValidationIssue[] } {
    const parsed = ReceiptCommitSchema.safeParse(body ?? {});
    if (parsed.success) {
        const nothing = parsed.data.items.length === 0
            && !(parsed.data.otherPurchases?.length)
            && !(parsed.data.checkShoppingItemIds?.length)
            && !parsed.data.expense;
        if (nothing) return { ok: false, issues: [{ path: '', message: 'nothing to commit' }] };
        return { ok: true, request: parsed.data };
    }
    return {
        ok: false,
        issues: parsed.error.issues.slice(0, 20).map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    };
}

// ─── The plan (no database) ──────────────────────────────────────────────────

export type PantryOperation =
    | { kind: 'create'; item: ReceiptCommitItem; unit: string | null; quantity: number }
    | { kind: 'increment'; item: ReceiptCommitItem; row: PantryRowLite; add: number };

export class CommitConflictError extends Error {
    constructor(readonly conflicts: ReceiptCommitConflict[]) {
        super('commit_conflict');
        this.name = 'CommitConflictError';
    }
}

/**
 * What each approved row does to the pantry, given the rows it adds to (as
 * locked by the transaction). Every conflict is collected, not only the first,
 * so the review can mark them all at once.
 */
export function planPantryOperations(
    items: readonly ReceiptCommitItem[],
    lockedRows: readonly PantryRowLite[],
): { operations: PantryOperation[]; conflicts: ReceiptCommitConflict[] } {
    const byId = new Map(lockedRows.map((row) => [row.id, row]));
    const operations: PantryOperation[] = [];
    const conflicts: ReceiptCommitConflict[] = [];
    for (const item of items) {
        if (item.action === 'create') {
            operations.push({ kind: 'create', item, unit: pantryUnitOf(item.unit), quantity: item.quantity });
            continue;
        }
        const row = item.pantryItemId ? byId.get(item.pantryItemId) : undefined;
        if (!row) {
            conflicts.push({ ref: item.ref, reason: 'pantry_item_missing' });
            continue;
        }
        const add = convertQuantity(item.quantity, item.unit, row.unit);
        if (add === null) {
            conflicts.push({ ref: item.ref, reason: 'unit_mismatch' });
            continue;
        }
        operations.push({ kind: 'increment', item, row, add });
    }
    return { operations, conflicts };
}

// ─── The transaction ─────────────────────────────────────────────────────────

const round2 = (value: number): number => Math.round(value * 100) / 100;

export interface CommitActor {
    /** The family (pantry_items.user_id). */
    familyId: string;
    /** Who confirmed the receipt, for the D / M attribution of the history. */
    actorId: string | null | undefined;
    /** Noon of the purchase day in the family's time zone. */
    occurredAt: Date;
}

/**
 * Applies the confirmed receipt inside `tx`. Throws CommitConflictError before
 * writing anything when a row cannot be applied; any database error also
 * propagates, and the caller's withTransaction rolls everything back.
 */
export async function commitStagedReceipt(
    tx: Pick<Transaction, 'query' | 'afterCommit'>,
    request: ParsedCommitRequest,
    actor: CommitActor,
    notify: (entity: 'pantry' | 'shopping' | 'budget', action: 'created' | 'updated') => void,
): Promise<ReceiptCommitResult> {
    const { familyId } = actor;
    const items = request.items as ReceiptCommitItem[];

    // Lock the rows to add to, so a tap on the pantry page in the meantime
    // cannot be lost between the read and the write.
    const targetIds = [...new Set(items.filter((item) => item.action === 'increment' && item.pantryItemId).map((item) => item.pantryItemId as string))];
    const locked = targetIds.length > 0
        ? (await tx.query(
            `SELECT id, name, quantity, unit, location, expires_on::text AS expires_on FROM pantry_items
             WHERE user_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE`,
            [familyId, targetIds],
        )).rows as PantryRowLite[]
        : [];

    const { operations, conflicts } = planPantryOperations(items, locked);
    if (conflicts.length > 0) throw new CommitConflictError(conflicts);

    // (a) The pantry.
    const done: ReceiptCommitResult['items'] = [];
    const held = new Map(locked.map((row) => [row.id, row.quantity === null ? null : Number(row.quantity)]));
    let created = 0;
    let incremented = 0;
    for (const operation of operations) {
        const expiresOn = operation.item.expiresOn ?? null;
        if (operation.kind === 'create') {
            const inserted = await tx.query(
                `INSERT INTO pantry_items (user_id, name, quantity, unit, location, expires_on)
                 VALUES ($1, $2, $3, $4, $5, $6::date) RETURNING id`,
                [familyId, operation.item.name, operation.quantity, operation.unit, operation.item.location, expiresOn],
            );
            done.push({ ref: operation.item.ref, action: 'create', pantryItemId: inserted.rows[0].id as string });
            created += 1;
            continue;
        }
        // More of what is there. Stock still at home keeps the earlier of the
        // two dates (it is eaten first); a product that had run out takes the
        // new pack's date.
        const before = held.get(operation.row.id) ?? null;
        const inStock = before !== null && before > 0;
        const quantity = round2((inStock ? before : 0) + operation.add);
        await tx.query(
            `UPDATE pantry_items
             SET quantity = $1,
                 expires_on = CASE WHEN $2::boolean THEN LEAST(expires_on, $3::date) ELSE COALESCE($3::date, expires_on) END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $4 AND user_id = $5`,
            [quantity, inStock, expiresOn, operation.row.id, familyId],
        );
        held.set(operation.row.id, quantity);
        done.push({ ref: operation.item.ref, action: 'increment', pantryItemId: operation.row.id });
        incremented += 1;
    }

    // (b) The shopping list: this family's unchecked items only.
    let shoppingChecked = 0;
    const checkIds = [...new Set(request.checkShoppingItemIds ?? [])];
    if (checkIds.length > 0) {
        const checked = await tx.query(
            `UPDATE shopping_items SET is_checked = true
             WHERE user_id = $1 AND id = ANY($2::uuid[]) AND is_checked = false RETURNING id`,
            [familyId, checkIds],
        );
        shoppingChecked = checked.rows.length;
    }

    // (c) The budget: one grocery expense for the whole receipt.
    let expenseId: string | null = null;
    if (request.expense) {
        const merchant = request.merchant?.trim() || null;
        const description = request.expense.description?.trim() || (merchant ? `${merchant} receipt` : 'Supermarket receipt');
        const entry = await tx.query(
            `INSERT INTO budget_entries (user_id, category, amount, description, date, is_expense, assigned_to)
             VALUES ($1, $2, $3, $4, $5::date, true, NULL) RETURNING id`,
            [familyId, request.expense.category, round2(request.expense.amount), description, request.purchaseDate],
        );
        expenseId = entry.rows[0].id as string;
    }

    // (d) Smart Restock: every product bought, kept in the pantry or not.
    const store = request.merchant?.trim() || null;
    const unitPrice = (lineTotal: number | null | undefined, quantity: number | null | undefined) =>
        (lineTotal !== null && lineTotal !== undefined && lineTotal > 0 && quantity ? round2(lineTotal / quantity) : null);
    const purchases: PurchaseInput[] = [
        ...items.map((item) => ({
            name: item.name,
            category: item.category,
            location: item.location,
            quantity: item.quantity,
            unit: pantryUnitOf(item.unit),
            unitPrice: unitPrice(item.lineTotal, item.quantity),
            store,
        })),
        ...(request.otherPurchases ?? [])
            // Fees, bags and discounts are not products to restock.
            .filter((purchase) => (purchase.lineTotal ?? 0) >= 0 && purchase.category !== 'other')
            .map((purchase) => ({
                name: purchase.name,
                category: purchase.category ?? null,
                quantity: purchase.quantity ?? null,
                unit: purchase.unit ? pantryUnitOf(purchase.unit) : null,
                unitPrice: unitPrice(purchase.lineTotal, purchase.quantity),
                store,
            })),
    ];
    const historyRecorded = purchases.length > 0
        ? await recordPurchases(tx.query, familyId, actor.actorId, 'receipt', purchases, { occurredAt: actor.occurredAt })
        : 0;

    tx.afterCommit(() => {
        if (created > 0 || incremented > 0 || historyRecorded > 0) notify('pantry', created > 0 ? 'created' : 'updated');
        if (shoppingChecked > 0) notify('shopping', 'updated');
        if (expenseId) notify('budget', 'created');
    });

    return { created, incremented, shoppingChecked, expenseId, historyRecorded, items: done };
}
