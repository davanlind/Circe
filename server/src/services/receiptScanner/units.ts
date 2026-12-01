// Circe Receipt Scanner: quantities and units. A receipt reads metric
// ("0.856 kg", "2 L"); the pantry holds free-text units typed by the family
// ("kg", "grams", "tins", nothing at all). These helpers say whether a scanned
// quantity can be added to an existing pantry row, and in which unit.

import type { ReceiptUnit } from '@openfamily/shared';

export const RECEIPT_UNITS: readonly ReceiptUnit[] = ['each', 'g', 'kg', 'ml', 'L'];

type Kind = 'count' | 'mass' | 'volume';
interface Measure {
    kind: Kind;
    /** How many base units (each, g, ml) one of this unit is. */
    factor: number;
}

const MEASURES: Array<[RegExp, Measure]> = [
    [/^(?:each|ea|x|pc|pcs|piece|pieces|unit|units|item|items|count|ct)$/, { kind: 'count', factor: 1 }],
    [/^(?:g|gm|gms|gr|gram|grams|gramme|grammes)$/, { kind: 'mass', factor: 1 }],
    [/^(?:kg|kgs|kilo|kilos|kilogram|kilograms|kilogramme|kilogrammes)$/, { kind: 'mass', factor: 1000 }],
    [/^(?:ml|millilitre|millilitres|milliliter|milliliters)$/, { kind: 'volume', factor: 1 }],
    [/^(?:l|lt|ltr|litre|litres|liter|liters)$/, { kind: 'volume', factor: 1000 }],
];

/**
 * What a unit measures. No unit at all is a count (a pantry row "Eggs, 6").
 * A word that is not a weight or a volume ("tins", "bunch") is null.
 */
export const measureOf = (unit: string | null | undefined): Measure | null => {
    const word = String(unit ?? '').trim().toLowerCase().replace(/\.$/, '');
    if (!word) return { kind: 'count', factor: 1 };
    for (const [pattern, measure] of MEASURES) if (pattern.test(word)) return measure;
    return null;
};

/** A unit the model or a person wrote, as one of the receipt units, or null. */
export const toReceiptUnit = (unit: unknown): ReceiptUnit | null => {
    if (typeof unit !== 'string') return null;
    const measure = measureOf(unit);
    if (!unit.trim() || !measure) return null;
    if (measure.kind === 'count') return 'each';
    if (measure.kind === 'mass') return measure.factor === 1 ? 'g' : 'kg';
    return measure.factor === 1 ? 'ml' : 'L';
};

const round3 = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * The scanned quantity in the unit of a pantry row, or null when it cannot be
 * added to it (a weight onto a count). A count may go onto a row counted in a
 * word of its own ("2 tins" + 1 = 3 tins).
 */
export const convertQuantity = (quantity: number, from: ReceiptUnit, toUnit: string | null | undefined): number | null => {
    const source = measureOf(from);
    if (!source) return null;
    const target = measureOf(toUnit);
    if (!target) return source.kind === 'count' ? round3(quantity) : null;
    if (source.kind !== target.kind) return null;
    return round3((quantity * source.factor) / target.factor);
};

/** How a receipt unit is stored in the pantry: a count has no unit. */
export const pantryUnitOf = (unit: ReceiptUnit): string | null => (unit === 'each' ? null : unit);
