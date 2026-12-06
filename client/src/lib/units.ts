import type {
    HouseholdCurrency,
    HouseholdPreferences,
    HouseholdRegion,
    HouseholdUnits,
    KioskCard,
    KitchenUnits,
} from '@openfamily/shared';
import { applyClockAndDate, formatNumber, intlLocale } from '../i18n/format';

export type { HouseholdPreferences, HouseholdRegion, HouseholdUnits, KioskCard };

/**
 * Circe's household units formatter: money, temperatures, flight altitude,
 * speed and distance, numeric dates and kitchen quantities, in the units the
 * family chose in Settings (shared/src/household.ts, stored by the server).
 * Everything goes through Intl.NumberFormat in the reader's language, so the
 * digits and separators follow the language while the units follow the home.
 *
 * The preferences provider (contexts/HouseholdPreferencesContext) keeps the
 * active units here as soon as they load, so a helper called without `units`
 * formats in the family's units; the clock and date order also reach
 * i18n/format.ts (formatTime, datePattern), which every page already uses.
 */

// ── Presets ──────────────────────────────────────────────────────────────────

export const REGION_PRESETS: Readonly<Record<HouseholdRegion, Readonly<HouseholdUnits>>> = {
    AU: {
        currency: 'AUD', currencyDisplay: 'narrowSymbol', temperature: 'celsius', altitude: 'ft', speed: 'kmh',
        distance: 'km', clock: '12h', dateOrder: 'DMY', kitchen: 'metric',
    },
    US: {
        currency: 'USD', currencyDisplay: 'narrowSymbol', temperature: 'fahrenheit', altitude: 'ft', speed: 'mph',
        distance: 'mi', clock: '12h', dateOrder: 'MDY', kitchen: 'imperial',
    },
    GB: {
        currency: 'GBP', currencyDisplay: 'narrowSymbol', temperature: 'celsius', altitude: 'ft', speed: 'mph',
        distance: 'mi', clock: '24h', dateOrder: 'DMY', kitchen: 'metric',
    },
    EU: {
        currency: 'EUR', currencyDisplay: 'narrowSymbol', temperature: 'celsius', altitude: 'm', speed: 'kmh',
        distance: 'km', clock: '24h', dateOrder: 'DMY', kitchen: 'metric',
    },
};

export const REGIONS = Object.keys(REGION_PRESETS) as HouseholdRegion[];
export const CURRENCIES: readonly HouseholdCurrency[] = ['AUD', 'USD', 'EUR', 'GBP', 'NZD', 'CAD', 'JPY'];

/** Mirrors server/src/lib/householdPreferences.ts: Australian units, every card on, quiet hours off. */
export const DEFAULT_PREFERENCES: Readonly<HouseholdPreferences> = {
    units: REGION_PRESETS.AU,
    kiosk: {
        cards: { schedule: true, meals: true, whereabouts: true, tasks: true, shopping: true, notes: true, restock: true, spells: true, smartHome: true, briefing: true, pinnedNotes: true, routines: true },
        quietHours: { enabled: false, start: '23:00', end: '06:30', dimLevel: 0.6, pauseFlyover: true },
    },
};

/** The preset these units are exactly, or null once any unit was changed on its own. */
export const matchingRegion = (units: HouseholdUnits): HouseholdRegion | null =>
    REGIONS.find((region) =>
        (Object.keys(REGION_PRESETS[region]) as Array<keyof HouseholdUnits>)
            .every((key) => REGION_PRESETS[region][key] === units[key])) ?? null;

// ── The family's units, for helpers called without them ─────────────────────

let active: HouseholdUnits = DEFAULT_PREFERENCES.units;

export const setActiveUnits = (units: HouseholdUnits): void => {
    active = units;
    applyClockAndDate(units.clock, units.dateOrder);
};

export const activeUnits = (): HouseholdUnits => active;

// ── Money ────────────────────────────────────────────────────────────────────

const moneyFormats = new Map<string, Intl.NumberFormat>();

/** "$12.50" (narrowSymbol) or "A$12.50" (symbol, in a language that is not Australian English). */
export const formatMoney = (amount: number, units: HouseholdUnits = active, currency: string = units.currency): string => {
    const key = `${intlLocale()}|${currency}|${units.currencyDisplay}`;
    let format = moneyFormats.get(key);
    if (!format) {
        try {
            format = new Intl.NumberFormat(intlLocale(), { style: 'currency', currency, currencyDisplay: units.currencyDisplay });
        } catch {
            // An old engine without narrowSymbol: the plain symbol.
            format = new Intl.NumberFormat(intlLocale(), { style: 'currency', currency });
        }
        moneyFormats.set(key, format);
    }
    return format.format(Number.isFinite(amount) ? amount : 0);
};

/** The currency's sign alone ("$", "€", "¥"), for a field label. */
export const currencySymbol = (units: HouseholdUnits = active): string =>
    formatMoney(0, units).replace(/[\d\s.,  ]/g, '') || units.currency;

// ── Temperature ──────────────────────────────────────────────────────────────

/** A Celsius reading in the family's unit, rounded to the degree. */
export const toTemperature = (celsius: number, units: HouseholdUnits = active): number =>
    Math.round(units.temperature === 'fahrenheit' ? (celsius * 9) / 5 + 32 : celsius);

export const temperatureSymbol = (units: HouseholdUnits = active): string =>
    (units.temperature === 'fahrenheit' ? '°F' : '°C');

/** "21°" on the Kiosk, "21 °C" with `withUnit`. */
export const formatTemperature = (celsius: number, units: HouseholdUnits = active, withUnit = false): string =>
    `${formatNumber(toTemperature(celsius, units))}${withUnit ? ` ${temperatureSymbol(units)}` : '°'}`;

// ── Flight altitude, speed, distance ────────────────────────────────────────

const FT_TO_M = 0.3048;
const KT_TO_KMH = 1.852;
const KT_TO_MPH = 1.150779;
const KM_TO_MI = 0.621371;
const KM_TO_NM = 0.539957;

const whole = (value: number): string => formatNumber(Math.round(value));

/** "4,200 ft", "1,280 m" or "4,200 ft · 1,280 m"; null when unknown. */
export const formatAltitude = (feet: number | null, units: HouseholdUnits = active): string | null => {
    if (feet === null) return null;
    const ft = `${whole(feet)} ft`;
    const m = `${whole(feet * FT_TO_M)} m`;
    if (units.altitude === 'ft') return ft;
    if (units.altitude === 'm') return m;
    return `${ft} · ${m}`;
};

/** "389 km/h", "210 kt", "242 mph" or "210 kt · 389 km/h"; null when unknown. */
export const formatSpeed = (knots: number | null, units: HouseholdUnits = active): string | null => {
    if (knots === null) return null;
    const kt = `${whole(knots)} kt`;
    const kmh = `${whole(knots * KT_TO_KMH)} km/h`;
    switch (units.speed) {
        case 'kt': return kt;
        case 'mph': return `${whole(knots * KT_TO_MPH)} mph`;
        case 'both': return `${kt} · ${kmh}`;
        default: return kmh;
    }
};

/** "850 m" / "2.4 km", "1.5 mi" or "1.3 nm". */
export const formatDistance = (km: number, units: HouseholdUnits = active): string => {
    const tenth = { maximumFractionDigits: 1 };
    if (units.distance === 'mi') return `${formatNumber(km * KM_TO_MI, tenth)} mi`;
    if (units.distance === 'nm') return `${formatNumber(km * KM_TO_NM, tenth)} nm`;
    return km < 1 ? `${formatNumber(Math.round(km * 100) * 10)} m` : `${formatNumber(km, tenth)} km`;
};

/** A wave or a swell: "0.6 m", or "2 ft" where distances are in miles. (The altitude unit is for aircraft.) */
export const formatWaveHeight = (metres: number, units: HouseholdUnits = active): string =>
    (units.distance === 'mi'
        ? `${formatNumber(metres / FT_TO_M, { maximumFractionDigits: 1 })} ft`
        : `${formatNumber(metres, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m`);

// ── Dates ────────────────────────────────────────────────────────────────────

const two = (n: number) => String(n).padStart(2, '0');

/** 23/11/2026, 11/23/2026 or 2026-11-23. */
export const formatNumericDate = (value: Date | string, units: HouseholdUnits = active): string => {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return typeof value === 'string' ? value : '';
    const d = two(date.getDate());
    const m = two(date.getMonth() + 1);
    const y = String(date.getFullYear());
    if (units.dateOrder === 'MDY') return `${m}/${d}/${y}`;
    if (units.dateOrder === 'YMD') return `${y}-${m}-${d}`;
    return `${d}/${m}/${y}`;
};

// ── Kitchen, pantry and recipes ─────────────────────────────────────────────

type Measure = { kind: 'mass' | 'volume'; base: number; system: KitchenUnits };

// Base: grams for mass, millilitres for volume. Longest spellings first.
const MEASURES: Array<[RegExp, Measure]> = [
    [/^fl\.?\s?oz\.?$/i, { kind: 'volume', base: 29.5735, system: 'imperial' }],
    [/^(kilogram(me)?s?|kilos?|kg)$/i, { kind: 'mass', base: 1000, system: 'metric' }],
    [/^(gram(me)?s?|gr|g)$/i, { kind: 'mass', base: 1, system: 'metric' }],
    [/^(millilit(re|er)s?|ml)$/i, { kind: 'volume', base: 1, system: 'metric' }],
    [/^(centilit(re|er)s?|cl)$/i, { kind: 'volume', base: 10, system: 'metric' }],
    [/^(decilit(re|er)s?|dl)$/i, { kind: 'volume', base: 100, system: 'metric' }],
    [/^(lit(re|er)s?|l)$/i, { kind: 'volume', base: 1000, system: 'metric' }],
    [/^(ounces?|oz)$/i, { kind: 'mass', base: 28.3495, system: 'imperial' }],
    [/^(pounds?|lbs?)$/i, { kind: 'mass', base: 453.592, system: 'imperial' }],
];

const measureOf = (unit: string): Measure | null =>
    MEASURES.find(([pattern]) => pattern.test(unit.trim()))?.[1] ?? null;

const parseAmount = (value: string | number): number | null => {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const text = value.trim();
    const mixed = /^(\d+)\s+(\d+)\/(\d+)$/.exec(text);
    if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
    const fraction = /^(\d+)\/(\d+)$/.exec(text);
    if (fraction) return Number(fraction[1]) / Number(fraction[2]);
    const number = Number(text.replace(',', '.'));
    return text !== '' && Number.isFinite(number) ? number : null;
};

/** At most two decimals, fewer for larger amounts ("1.25", "7.1", "450"). */
const neat = (value: number): number => {
    const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
};

/**
 * A quantity in the family's kitchen units: 200 g reads "7.05 oz" in an
 * imperial kitchen, 2 lb reads "907 g" in a metric one, 1500 ml reads "1.5 L".
 * A unit that is not a weight or a volume (cups, cans, cloves) is left alone.
 */
export const kitchenQuantity = (
    quantity: string | number,
    unit: string | null | undefined,
    units: HouseholdUnits = active
): { quantity: number | string; unit: string } => {
    const measure = unit ? measureOf(unit) : null;
    const amount = parseAmount(quantity);
    if (!measure || amount === null || measure.system === units.kitchen) return { quantity, unit: unit ?? '' };
    const base = amount * measure.base;
    if (units.kitchen === 'metric') {
        if (measure.kind === 'mass') return base >= 1000 ? { quantity: neat(base / 1000), unit: 'kg' } : { quantity: neat(base), unit: 'g' };
        return base >= 1000 ? { quantity: neat(base / 1000), unit: 'L' } : { quantity: neat(base), unit: 'ml' };
    }
    if (measure.kind === 'mass') {
        const oz = base / 28.3495;
        return oz >= 16 ? { quantity: neat(oz / 16), unit: 'lb' } : { quantity: neat(oz), unit: 'oz' };
    }
    return { quantity: neat(base / 29.5735), unit: 'fl oz' };
};

/** "7.05 oz", or the quantity and unit as they were. */
export const formatKitchenQuantity = (
    quantity: string | number,
    unit: string | null | undefined,
    units: HouseholdUnits = active
): string => {
    const shown = kitchenQuantity(quantity, unit, units);
    const amount = typeof shown.quantity === 'number' ? formatNumber(shown.quantity) : shown.quantity;
    return shown.unit ? `${amount} ${shown.unit}` : String(amount);
};

const LINE_QUANTITY = /^(\s*)(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?)\s*(fl\.?\s?oz\.?|kilogram(?:me)?s?|kilos?|kg|gram(?:me)?s?|gr|g|millilit(?:re|er)s?|ml|centilit(?:re|er)s?|cl|decilit(?:re|er)s?|dl|lit(?:re|er)s?|l|ounces?|oz|pounds?|lbs?)(?![\p{L}\d])/iu;

/** A recipe line ("200 g flour") with its leading weight or volume in the family's kitchen units. */
export const convertIngredientLine = (line: string, units: HouseholdUnits = active): string => {
    const match = LINE_QUANTITY.exec(line);
    if (!match) return line;
    const [whole, indent, amount, unit] = match;
    const measure = measureOf(unit);
    if (!measure || measure.system === units.kitchen) return line;
    return `${indent}${formatKitchenQuantity(amount, unit, units)}${line.slice(whole.length)}`;
};
