// Circe Receipt Scanner: do the rows add up to the total? A missed or doubled
// row, or a discount read as a charge, shows up here before anything is saved,
// so the review can say which rows to check.

import type { ReceiptReconciliation } from '@openfamily/shared';

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Rounding allowed between the rows and the total: 1 %, and never under 5 cents (cash rounding). */
export const reconciliationTolerance = (total: number): number => Math.max(0.05, round2(Math.abs(total) * 0.01));

export function reconcileReceipt(
    items: ReadonlyArray<{ id: string; lineTotal: number | null }>,
    total: number | null,
): ReceiptReconciliation {
    const priced = items.filter((item) => item.lineTotal !== null) as Array<{ id: string; lineTotal: number }>;
    const linesTotal = round2(priced.reduce((sum, item) => sum + item.lineTotal, 0));
    const unpricedLines = items.length - priced.length;
    const base = { total, linesTotal, pricedLines: priced.length, unpricedLines };

    if (total === null) {
        return { ...base, status: 'no_total', difference: null, tolerance: 0, suspectItemIds: [] };
    }

    const tolerance = reconciliationTolerance(total);
    const difference = round2(total - linesTotal);
    if (Math.abs(difference) <= tolerance) {
        return { ...base, status: 'balanced', difference, tolerance, suspectItemIds: [] };
    }

    // Rows that would explain the gap on their own: one read twice (the rows
    // are over by its amount), or a discount read as a charge (over by twice
    // its amount). With no amount read for some rows, they are the suspects.
    const close = (a: number, b: number) => Math.abs(a - b) <= tolerance;
    const suspects = new Set<string>();
    if (difference < 0) {
        for (const item of priced) {
            if (item.lineTotal > 0 && close(item.lineTotal, -difference)) suspects.add(item.id);
            if (item.lineTotal > 0 && close(2 * item.lineTotal, -difference)) suspects.add(item.id);
        }
    }
    for (const item of items) if (item.lineTotal === null) suspects.add(item.id);

    return {
        ...base,
        status: unpricedLines > 0 ? 'incomplete' : 'mismatch',
        difference,
        tolerance,
        suspectItemIds: [...suspects],
    };
}
