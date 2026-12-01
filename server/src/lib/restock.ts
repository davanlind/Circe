import type { QueryFn } from '../db';
import type { RestockOverview, RestockSuggestion } from '@openfamily/shared';
import { addDays, dayInZone, familyTimeZone } from './timeZone';
import { itemSimilarity, normaliseItemName, SAME_ITEM_THRESHOLD } from './itemNames';
import logger from './logger';

// Smart Restock: what the family buys again and again, and when it is due.
//
// Every purchase is written to pantry_purchase_history (migrations/circe.ts):
// an applied receipt, a product added or restocked in the pantry, a shopping
// item ticked off. The cadence is plain arithmetic over those rows, no AI:
// once a product has been bought twice, the mean gap between purchases says
// when the next one is due.

/** Suggest what is due within this many days, or overdue. */
export const RESTOCK_WINDOW_DAYS = 3;
/** Purchases closer than this are one shop (a receipt and a ticked-off item). */
export const SAME_SHOP_DAYS = 2;
/** A cadence needs this many separate purchases (one full cycle measured). */
export const MIN_PURCHASES = 2;
/** The mean is taken over the most recent gaps only, so habits can change. */
const RECENT_GAPS = 6;
/** How long a snooze lasts unless told otherwise. */
export const SNOOZE_DAYS = 7;
/** An existing product key this close to a new name is the same product. */
const ALIAS_THRESHOLD = 0.8;

export type PurchaseSource = 'receipt' | 'pantry' | 'shopping';

export interface PurchaseInput {
    name: string;
    /** A short generic name ("milk"), preferred over the full name to group purchases. */
    genericName?: string | null;
    category?: string | null;
    location?: string | null;
    quantity?: number | null;
    unit?: string | null;
    unitPrice?: number | null;
    store?: string | null;
}

const clip = (value: unknown, length: number): string | null => {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    return text ? text.slice(0, length) : null;
};

const finiteOrNull = (value: unknown): number | null => {
    const number = typeof value === 'string' ? Number(value) : value;
    return typeof number === 'number' && Number.isFinite(number) ? number : null;
};

/**
 * The key a product's purchases are grouped under. A name close enough to a
 * key the family already uses ("full cream milk" to "milk") takes that key, so
 * a product bought from a receipt one week and ticked off the list the next
 * still forms one history.
 */
export const resolveItemKey = (input: { name: string; genericName?: string | null }, knownKeys: readonly string[]): string => {
    const own = normaliseItemName(input.genericName || input.name) || normaliseItemName(input.name);
    if (!own) return '';
    if (knownKeys.includes(own)) return own;
    let best = '';
    let bestScore = 0;
    for (const key of knownKeys) {
        const score = Math.max(itemSimilarity(own, key), input.genericName ? 0 : itemSimilarity(input.name, key));
        if (score > bestScore) {
            best = key;
            bestScore = score;
        }
    }
    return bestScore >= ALIAS_THRESHOLD ? best : own;
};

export interface RecordOptions {
    /** When it happened (a receipt's date); now by default. */
    occurredAt?: Date;
    event?: 'purchased' | 'consumed';
    /** Skip a product that already has the same event this recently. */
    skipIfRecentHours?: number;
}

/**
 * Writes purchases (or, with event 'consumed', products that ran out) to the
 * history, inside the caller's transaction when it passes one. Returns how
 * many rows were written. A row without a usable name is skipped.
 */
export const recordPurchases = async (
    run: QueryFn,
    familyId: string,
    actorId: string | null | undefined,
    source: PurchaseSource,
    items: readonly PurchaseInput[],
    options: RecordOptions = {},
): Promise<number> => {
    if (items.length === 0) return 0;
    const event = options.event ?? 'purchased';
    const known = await run(
        'SELECT DISTINCT normalized_name FROM pantry_purchase_history WHERE user_id = $1',
        [familyId],
    );
    const keys: string[] = known.rows.map((row: { normalized_name: string }) => row.normalized_name);
    let written = 0;
    for (const item of items) {
        const displayName = clip(item.name, 255);
        if (!displayName) continue;
        const key = resolveItemKey({ name: displayName, genericName: clip(item.genericName, 120) }, keys);
        if (!key) continue;
        if (!keys.includes(key)) keys.push(key);
        if (options.skipIfRecentHours) {
            // Several taps of "+1", or a product ticked off then put away, are
            // one purchase: the first one recorded stands.
            const recent = await run(
                `SELECT 1 FROM pantry_purchase_history
                 WHERE user_id = $1 AND normalized_name = $2 AND event = $3
                   AND occurred_at > now() - make_interval(hours => $4::int)
                 LIMIT 1`,
                [familyId, key, event, options.skipIfRecentHours],
            );
            if (recent.rows.length > 0) continue;
        }
        await run(
            `INSERT INTO pantry_purchase_history
                (user_id, normalized_name, display_name, category, location, quantity, unit, unit_price, store, event, source, occurred_at, recorded_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12::timestamptz, now()), $13)`,
            [
                familyId,
                key,
                displayName,
                clip(item.category, 30),
                clip(item.location, 20),
                finiteOrNull(item.quantity),
                clip(item.unit, 50),
                finiteOrNull(item.unitPrice),
                clip(item.store, 100),
                event,
                source,
                options.occurredAt ? options.occurredAt.toISOString() : null,
                actorId ?? null,
            ],
        );
        written += 1;
    }
    return written;
};

/**
 * Records purchases outside any transaction, for the routes where history is
 * a side effect (a pantry add, a ticked-off item): a failure is logged and
 * never fails what the family actually asked for.
 */
export const recordPurchasesQuietly = async (
    run: QueryFn,
    familyId: string,
    actorId: string | null | undefined,
    source: PurchaseSource,
    items: readonly PurchaseInput[],
    options: RecordOptions = {},
): Promise<void> => {
    try {
        await recordPurchases(run, familyId, actorId, source, items, options);
    } catch (error) {
        logger.warn('restock.record_failed', { source, error: error instanceof Error ? error.message : String(error) });
    }
};

/**
 * Takes back the purchase a tick just recorded, when the tick is undone (the
 * Kiosk's "Undo", or unticking a shopping item by mistake): the most recent
 * row of that product from that source within the last day.
 */
export const forgetRecentPurchaseQuietly = async (
    run: QueryFn,
    familyId: string,
    name: string,
    source: PurchaseSource,
): Promise<void> => {
    try {
        await run(
            `DELETE FROM pantry_purchase_history
             WHERE id = (
                 SELECT id FROM pantry_purchase_history
                 WHERE user_id = $1 AND display_name = $2 AND source = $3 AND event = 'purchased'
                   AND occurred_at > now() - interval '1 day'
                 ORDER BY occurred_at DESC, created_at DESC LIMIT 1
             )`,
            [familyId, String(name ?? '').trim().slice(0, 255), source],
        );
    } catch (error) {
        logger.warn('restock.forget_failed', { source, error: error instanceof Error ? error.message : String(error) });
    }
};

/** The whole days from one calendar day to another (YYYY-MM-DD). */
export const daysBetween = (from: string, to: string): number => {
    const start = Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, Number(from.slice(8, 10)));
    const end = Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)) - 1, Number(to.slice(8, 10)));
    return Math.round((end - start) / 86_400_000);
};

export interface Cadence {
    /** The first day of each separate purchase, oldest first. */
    purchaseDays: string[];
    avgIntervalDays: number;
    lastPurchasedOn: string;
    nextDueOn: string;
}

/**
 * The rhythm of one product from the days it was bought (any order, repeats
 * allowed): purchases fewer than SAME_SHOP_DAYS apart count once, and the mean
 * of the most recent gaps gives the next due day. Null before MIN_PURCHASES
 * separate purchases.
 */
export const computeCadence = (days: readonly string[]): Cadence | null => {
    const sorted = [...new Set(days.map((day) => day.slice(0, 10)))].sort();
    const purchaseDays: string[] = [];
    for (const day of sorted) {
        const previous = purchaseDays[purchaseDays.length - 1];
        if (previous === undefined || daysBetween(previous, day) >= SAME_SHOP_DAYS) purchaseDays.push(day);
    }
    if (purchaseDays.length < MIN_PURCHASES) return null;
    const gaps: number[] = [];
    for (let index = 1; index < purchaseDays.length; index += 1) {
        gaps.push(daysBetween(purchaseDays[index - 1], purchaseDays[index]));
    }
    const recent = gaps.slice(-RECENT_GAPS);
    const avgIntervalDays = Math.round((recent.reduce((sum, gap) => sum + gap, 0) / recent.length) * 10) / 10;
    const lastPurchasedOn = purchaseDays[purchaseDays.length - 1];
    return {
        purchaseDays,
        avgIntervalDays,
        lastPurchasedOn,
        nextDueOn: addDays(lastPurchasedOn, Math.max(1, Math.round(avgIntervalDays))),
    };
};

/**
 * A cadence that has gone quiet: overdue by more than twice its interval (and
 * at least a fortnight), the family has most likely stopped buying it.
 */
export const isStale = (cadence: Cadence, today: string): boolean =>
    daysBetween(cadence.nextDueOn, today) > Math.max(2 * cadence.avgIntervalDays, 14);

interface HistoryRow {
    normalized_name: string;
    display_name: string;
    location: string | null;
    unit_price: string | null;
    store: string | null;
    occurred_at: Date;
    snoozed_until: Date | null;
    dismissed_at: Date | null;
}

/**
 * What the family will probably need again soon: products due within
 * RESTOCK_WINDOW_DAYS or overdue, most urgent first, leaving out what is
 * already on the shopping list, snoozed, dismissed until the next purchase,
 * or gone stale.
 */
export const loadRestockOverview = async (run: QueryFn, familyId: string, now = new Date()): Promise<RestockOverview> => {
    const zone = await familyTimeZone(familyId);
    const today = dayInZone(now, zone);
    const [history, shopping] = await Promise.all([
        run(
            `SELECT normalized_name, display_name, location, unit_price, store, occurred_at, snoozed_until, dismissed_at
             FROM pantry_purchase_history
             WHERE user_id = $1 AND event = 'purchased'
             ORDER BY normalized_name, occurred_at, created_at`,
            [familyId],
        ),
        run('SELECT name FROM shopping_items WHERE user_id = $1 AND is_checked = false', [familyId]),
    ]);
    const onList: string[] = shopping.rows.map((row: { name: string }) => row.name);

    const byKey = new Map<string, HistoryRow[]>();
    for (const row of history.rows as HistoryRow[]) {
        const rows = byKey.get(row.normalized_name) ?? [];
        rows.push(row);
        byKey.set(row.normalized_name, rows);
    }

    let learnedItems = 0;
    const suggestions: RestockSuggestion[] = [];
    for (const [key, rows] of byKey) {
        const cadence = computeCadence(rows.map((row) => dayInZone(new Date(row.occurred_at), zone)));
        if (!cadence) continue;
        learnedItems += 1;
        const latest = rows[rows.length - 1];
        const dueInDays = daysBetween(today, cadence.nextDueOn);
        if (dueInDays > RESTOCK_WINDOW_DAYS || isStale(cadence, today)) continue;
        if (latest.dismissed_at) continue;
        if (latest.snoozed_until && new Date(latest.snoozed_until).getTime() > now.getTime()) continue;
        if (onList.some((name) => itemSimilarity(name, key) >= SAME_ITEM_THRESHOLD || itemSimilarity(name, latest.display_name) >= SAME_ITEM_THRESHOLD)) continue;
        suggestions.push({
            key,
            name: latest.display_name,
            location: (latest.location as RestockSuggestion['location']) ?? null,
            purchaseCount: cadence.purchaseDays.length,
            avgIntervalDays: cadence.avgIntervalDays,
            lastPurchasedOn: cadence.lastPurchasedOn,
            daysSinceLast: daysBetween(cadence.lastPurchasedOn, today),
            nextDueOn: cadence.nextDueOn,
            dueInDays,
            lastStore: latest.store,
            lastUnitPrice: latest.unit_price === null ? null : Number(latest.unit_price),
        });
    }
    suggestions.sort((a, b) => a.dueInDays - b.dueInDays || a.name.localeCompare(b.name));
    return { suggestions, trackedItems: byKey.size, learnedItems, windowDays: RESTOCK_WINDOW_DAYS };
};

/**
 * Marks the latest purchase of a product: snoozed until a moment, or
 * dismissed until it is bought again. Returns false when the family has no
 * such product.
 */
export const markLatestPurchase = async (
    run: QueryFn,
    familyId: string,
    key: string,
    change: { snoozedUntil: Date } | { dismissed: true },
): Promise<boolean> => {
    const assignment = 'snoozedUntil' in change ? 'snoozed_until = $3' : 'dismissed_at = now()';
    const params: unknown[] = [familyId, key];
    if ('snoozedUntil' in change) params.push(change.snoozedUntil.toISOString());
    const result = await run(
        `UPDATE pantry_purchase_history SET ${assignment}
         WHERE id = (
             SELECT id FROM pantry_purchase_history
             WHERE user_id = $1 AND normalized_name = $2 AND event = 'purchased'
             ORDER BY occurred_at DESC, created_at DESC LIMIT 1
         )
         RETURNING id`,
        params,
    );
    return result.rows.length > 0;
};
