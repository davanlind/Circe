// Household preferences: how the family reads money, temperatures, distances,
// times and kitchen quantities, and how its wall Kiosk behaves. One set for the
// whole family, stored on the owner's row (server/src/lib/householdPreferences.ts,
// GET/PUT /api/household/preferences) and applied by the client's formatter
// (client/src/lib/units.ts). Types only: the server and the client import them
// with `import type`, so nothing here runs.

/** The one-click regional presets of Settings. */
export type HouseholdRegion = 'AU' | 'US' | 'GB' | 'EU';

export type HouseholdCurrency = 'AUD' | 'USD' | 'EUR' | 'GBP' | 'NZD' | 'CAD' | 'JPY';
/** `narrowSymbol` writes "$" for any dollar; `symbol` may write "A$" or "US$" depending on the language. */
export type CurrencyDisplay = 'narrowSymbol' | 'symbol';
export type TemperatureUnit = 'celsius' | 'fahrenheit';
/** Flight altitude: feet, metres, or both ("4,200 ft · 1,280 m"). */
export type AltitudeUnit = 'ft' | 'm' | 'both';
/** Flight speed: km/h, knots, mph, or both ("210 kt · 389 km/h"). */
export type SpeedUnit = 'kmh' | 'kt' | 'mph' | 'both';
/** Flight distance and the radius settings: kilometres, miles or nautical miles. */
export type DistanceUnit = 'km' | 'mi' | 'nm';
export type ClockFormat = '12h' | '24h';
/** Numeric dates: DD/MM/YYYY, MM/DD/YYYY or YYYY-MM-DD; written-out dates follow the same order. */
export type DateOrder = 'DMY' | 'MDY' | 'YMD';
/** Kitchen, pantry and recipe quantities: g / kg / ml / L, or oz / lb / fl oz. */
export type KitchenUnits = 'metric' | 'imperial';

export interface HouseholdUnits {
    currency: HouseholdCurrency;
    currencyDisplay: CurrencyDisplay;
    temperature: TemperatureUnit;
    altitude: AltitudeUnit;
    speed: SpeedUnit;
    distance: DistanceUnit;
    clock: ClockFormat;
    dateOrder: DateOrder;
    kitchen: KitchenUnits;
}

/**
 * The Kiosk dashboard's cards, each of which can be switched off. `spells`: the
 * Circe Spells banner; `smartHome`: Smart Home Quick Controls; `briefing`: the
 * Morning Briefing; `pinnedNotes`: the Shared Notes pinned to the Kiosk;
 * `routines`: Daily Routines & Bins.
 */
export type KioskCard = 'schedule' | 'meals' | 'whereabouts' | 'tasks' | 'shopping' | 'notes' | 'restock' | 'spells' | 'smartHome' | 'briefing' | 'pinnedNotes' | 'routines';

/** The Kiosk's night: dimmed, and optionally without the flyover glow and pop-ups. */
export interface KioskQuietHours {
    enabled: boolean;
    /** Local wall-clock times on the Kiosk, "HH:mm" (24 h). An end before the start runs past midnight. */
    start: string;
    end: string;
    /** How much the screen darkens, 0 (not at all) to 0.9. */
    dimLevel: number;
    /** No hearth veil and no automatic flight card while quiet (aircraft still drawn, dimmed). */
    pauseFlyover: boolean;
}

export interface KioskPreferences {
    cards: Record<KioskCard, boolean>;
    quietHours: KioskQuietHours;
}

export interface HouseholdPreferences {
    units: HouseholdUnits;
    kiosk: KioskPreferences;
}

/** PUT /api/household/preferences: any part, merged into what is stored. */
export interface HouseholdPreferencesUpdate {
    units?: Partial<HouseholdUnits>;
    kiosk?: {
        cards?: Partial<Record<KioskCard, boolean>>;
        quietHours?: Partial<KioskQuietHours>;
    };
}
