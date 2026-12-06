import type {
    HouseholdPreferences,
    HouseholdUnits,
    KioskCard,
    KioskQuietHours,
} from '@openfamily/shared';

/**
 * Circe's household preferences (shared/src/household.ts): the units and
 * currency the whole family reads, and how the wall Kiosk behaves. Stored as
 * JSON text on the family owner's row (users.household_prefs, migration
 * circe/0002); NULL or damaged fields fall back to the Australian defaults one
 * by one, so a half-written value never breaks a screen.
 */

/** Australia: the household's home (AGENTS.md household defaults). */
export const HOUSEHOLD_UNITS_DEFAULTS: Readonly<HouseholdUnits> = Object.freeze({
    currency: 'AUD',
    currencyDisplay: 'narrowSymbol',
    temperature: 'celsius',
    altitude: 'ft',
    speed: 'kmh',
    distance: 'km',
    clock: '12h',
    dateOrder: 'DMY',
    kitchen: 'metric',
});

// 'restock' is Smart Restock's "Restock due" strip (only shown while something is due);
// 'spells' is the Circe Spells banner (only shown while a spell is cast);
// 'smartHome' is Smart Home Quick Controls (the pinned Home Assistant devices);
// 'briefing' is the Morning Briefing (until dismissed for the day);
// 'pinnedNotes' is the Shared Notes pinned to the Kiosk (only shown while one is);
// 'routines' is Daily Routines & Bins.
export const KIOSK_CARDS: readonly KioskCard[] = ['schedule', 'meals', 'whereabouts', 'tasks', 'shopping', 'notes', 'restock', 'spells', 'smartHome', 'briefing', 'pinnedNotes', 'routines'];

export const QUIET_HOURS_DEFAULTS: Readonly<KioskQuietHours> = Object.freeze({
    enabled: false,
    start: '23:00',
    end: '06:30',
    dimLevel: 0.6,
    pauseFlyover: true,
});

export const MAX_DIM_LEVEL = 0.9;

export const householdDefaults = (): HouseholdPreferences => ({
    units: { ...HOUSEHOLD_UNITS_DEFAULTS },
    kiosk: {
        cards: Object.fromEntries(KIOSK_CARDS.map((card) => [card, true])) as Record<KioskCard, boolean>,
        quietHours: { ...QUIET_HOURS_DEFAULTS },
    },
});

// Every allowed value, typed so that a value added to a shared union and
// forgotten here fails to compile.
const CHOICES: { [K in keyof HouseholdUnits]: Record<HouseholdUnits[K], true> } = {
    currency: { AUD: true, USD: true, EUR: true, GBP: true, NZD: true, CAD: true, JPY: true },
    currencyDisplay: { narrowSymbol: true, symbol: true },
    temperature: { celsius: true, fahrenheit: true },
    altitude: { ft: true, m: true, both: true },
    speed: { kmh: true, kt: true, mph: true, both: true },
    distance: { km: true, mi: true, nm: true },
    clock: { '12h': true, '24h': true },
    dateOrder: { DMY: true, MDY: true, YMD: true },
    kitchen: { metric: true, imperial: true },
};

const UNIT_KEYS = Object.keys(CHOICES) as Array<keyof HouseholdUnits>;

const isChoice = <K extends keyof HouseholdUnits>(key: K, value: unknown): value is HouseholdUnits[K] =>
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(CHOICES[key], value);

const isClockTime = (value: unknown): value is string =>
    typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);

const isDimLevel = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_DIM_LEVEL;

const asObject = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

/** The stored JSON text, completed field by field with the defaults. */
export const parseHouseholdPreferences = (raw: unknown): HouseholdPreferences => {
    const prefs = householdDefaults();
    let stored: Record<string, unknown> | null = null;
    if (typeof raw === 'string' && raw.trim()) {
        try {
            stored = asObject(JSON.parse(raw));
        } catch {
            // Damaged JSON: the defaults.
        }
    }
    if (!stored) return prefs;

    const units = asObject(stored.units);
    if (units) {
        for (const key of UNIT_KEYS) {
            const value = units[key];
            if (isChoice(key, value)) (prefs.units as unknown as Record<string, unknown>)[key] = value;
        }
    }

    const kiosk = asObject(stored.kiosk);
    const cards = asObject(kiosk?.cards);
    if (cards) {
        for (const card of KIOSK_CARDS) {
            if (typeof cards[card] === 'boolean') prefs.kiosk.cards[card] = cards[card] as boolean;
        }
    }
    const quiet = asObject(kiosk?.quietHours);
    if (quiet) {
        const q = prefs.kiosk.quietHours;
        if (typeof quiet.enabled === 'boolean') q.enabled = quiet.enabled;
        if (isClockTime(quiet.start)) q.start = quiet.start;
        if (isClockTime(quiet.end)) q.end = quiet.end;
        if (isDimLevel(quiet.dimLevel)) q.dimLevel = quiet.dimLevel;
        if (typeof quiet.pauseFlyover === 'boolean') q.pauseFlyover = quiet.pauseFlyover;
    }
    return prefs;
};

export type HouseholdPreferencesError =
    | 'invalid_payload'
    | 'invalid_units'
    | `invalid_${keyof HouseholdUnits}`
    | 'invalid_kiosk'
    | 'invalid_kiosk_card'
    | 'invalid_quiet_hours'
    | 'invalid_quiet_enabled'
    | 'invalid_quiet_start'
    | 'invalid_quiet_end'
    | 'invalid_dim_level'
    | 'invalid_pause_flyover';

export type HouseholdPreferencesUpdateResult =
    | { ok: true; preferences: HouseholdPreferences }
    | { ok: false; error: HouseholdPreferencesError };

/**
 * A partial update from PUT /api/household/preferences, merged into the
 * current preferences. Strict, unlike the parser: any unknown value is refused
 * with the name of the field, and nothing is half applied.
 */
export const applyHouseholdPreferencesUpdate = (
    current: HouseholdPreferences,
    body: unknown
): HouseholdPreferencesUpdateResult => {
    const input = asObject(body);
    if (!input) return { ok: false, error: 'invalid_payload' };
    const next: HouseholdPreferences = {
        units: { ...current.units },
        kiosk: { cards: { ...current.kiosk.cards }, quietHours: { ...current.kiosk.quietHours } },
    };

    if ('units' in input) {
        const units = asObject(input.units);
        if (!units) return { ok: false, error: 'invalid_units' };
        for (const key of Object.keys(units)) {
            if (!(UNIT_KEYS as string[]).includes(key)) return { ok: false, error: 'invalid_units' };
            const unitKey = key as keyof HouseholdUnits;
            if (!isChoice(unitKey, units[key])) return { ok: false, error: `invalid_${unitKey}` };
            (next.units as unknown as Record<string, unknown>)[key] = units[key];
        }
    }

    if ('kiosk' in input) {
        const kiosk = asObject(input.kiosk);
        if (!kiosk) return { ok: false, error: 'invalid_kiosk' };
        if ('cards' in kiosk) {
            const cards = asObject(kiosk.cards);
            if (!cards) return { ok: false, error: 'invalid_kiosk_card' };
            for (const [card, shown] of Object.entries(cards)) {
                if (!(KIOSK_CARDS as string[]).includes(card) || typeof shown !== 'boolean') {
                    return { ok: false, error: 'invalid_kiosk_card' };
                }
                next.kiosk.cards[card as KioskCard] = shown;
            }
        }
        if ('quietHours' in kiosk) {
            const quiet = asObject(kiosk.quietHours);
            if (!quiet) return { ok: false, error: 'invalid_quiet_hours' };
            const q = next.kiosk.quietHours;
            if ('enabled' in quiet) {
                if (typeof quiet.enabled !== 'boolean') return { ok: false, error: 'invalid_quiet_enabled' };
                q.enabled = quiet.enabled;
            }
            if ('start' in quiet) {
                if (!isClockTime(quiet.start)) return { ok: false, error: 'invalid_quiet_start' };
                q.start = quiet.start;
            }
            if ('end' in quiet) {
                if (!isClockTime(quiet.end)) return { ok: false, error: 'invalid_quiet_end' };
                q.end = quiet.end;
            }
            if ('dimLevel' in quiet) {
                if (!isDimLevel(quiet.dimLevel)) return { ok: false, error: 'invalid_dim_level' };
                q.dimLevel = Math.round(quiet.dimLevel * 100) / 100;
            }
            if ('pauseFlyover' in quiet) {
                if (typeof quiet.pauseFlyover !== 'boolean') return { ok: false, error: 'invalid_pause_flyover' };
                q.pauseFlyover = quiet.pauseFlyover;
            }
        }
    }

    return { ok: true, preferences: next };
};
