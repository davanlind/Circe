// Circe Receipt Scanner: is a scanned product more of something already in
// the pantry? Names are compared the way a person would (lib/itemNames:
// "Full Cream Milk 2 L" is "milk", "Bananas" is "banana"), case and plurals
// aside. The review then offers "add to what is there" or "a new row".

import type { ReceiptPantryMatch, ReceiptRowAction, ScannedReceiptItem } from '@openfamily/shared';
import { itemSimilarity, SAME_ITEM_THRESHOLD } from '../../lib/itemNames';
import { convertQuantity } from './units';

/** A pantry row as the database returns it (quantity is a decimal, as text). */
export interface PantryRowLite {
    id: string;
    name: string;
    quantity: string | number | null;
    unit: string | null;
    location: string;
    expires_on: string | null;
}

/** From this score on, adding to the existing row is offered first. */
export const STRONG_PANTRY_MATCH = 0.85;
const MAX_MATCHES = 3;

const heldQuantity = (value: string | number | null): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
};

/** Existing pantry rows the item may be more of, best first. */
export function pantryMatchesFor(
    item: Pick<ScannedReceiptItem, 'rawName' | 'normalizedName' | 'unit' | 'location'>,
    rows: readonly PantryRowLite[],
): ReceiptPantryMatch[] {
    const scored: ReceiptPantryMatch[] = [];
    for (const row of rows) {
        // The printed text is a fallback: abbreviations make it weaker.
        const byName = itemSimilarity(item.normalizedName, row.name);
        const byRaw = item.rawName ? itemSimilarity(item.rawName, row.name) * 0.95 : 0;
        let score = Math.max(byName, byRaw);
        if (score < SAME_ITEM_THRESHOLD) continue;
        // Two rows as alike: the one kept in the same place first.
        if (row.location === item.location) score = Math.min(1, score + 0.02);
        scored.push({
            pantryItemId: row.id,
            name: row.name,
            quantity: heldQuantity(row.quantity),
            unit: row.unit,
            location: row.location,
            expiresOn: row.expires_on ? String(row.expires_on).slice(0, 10) : null,
            score: Math.round(score * 100) / 100,
            unitCompatible: convertQuantity(1, item.unit, row.unit) !== null,
        });
    }
    return scored
        .sort((a, b) => b.score - a.score || Number(b.unitCompatible) - Number(a.unitCompatible))
        .slice(0, MAX_MATCHES);
}

/**
 * What the review starts with. More of the best match when it is surely the
 * same product, in a unit it can be added to, and either side has no date or
 * the pantry had run out of it (rice, tins, a finished jar). A dated pack
 * next to a dated pack stays a row of its own, so the older one is eaten first.
 */
export function suggestRowAction(
    item: Pick<ScannedReceiptItem, 'suggestedExpiry'>,
    matches: readonly ReceiptPantryMatch[],
): ReceiptRowAction {
    const best = matches[0];
    if (!best || !best.unitCompatible || best.score < STRONG_PANTRY_MATCH) return 'create';
    if (best.expiresOn === null || item.suggestedExpiry === null) return 'increment';
    if (best.quantity === null || best.quantity <= 0) return 'increment';
    return 'create';
}

/** Matches and the starting action for every pantry product of a scan. */
export function attachPantryMatches(items: ScannedReceiptItem[], rows: readonly PantryRowLite[]): ScannedReceiptItem[] {
    return items.map((item) => {
        if (!item.isPantryItem) return { ...item, pantryMatches: [], suggestedAction: 'create' };
        const pantryMatches = pantryMatchesFor(item, rows);
        return { ...item, pantryMatches, suggestedAction: suggestRowAction(item, pantryMatches) };
    });
}
