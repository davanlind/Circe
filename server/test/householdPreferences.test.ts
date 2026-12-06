import { describe, expect, it } from 'vitest';
import {
    applyHouseholdPreferencesUpdate,
    householdDefaults,
    parseHouseholdPreferences,
} from '../src/lib/householdPreferences';

// Household preferences without the database: the stored JSON and the PUT body.

const DEFAULTS = householdDefaults();

describe('household preferences', () => {
    it('start Australian, with every Kiosk card on and quiet hours off', () => {
        expect(parseHouseholdPreferences(null)).toEqual(DEFAULTS);
        expect(DEFAULTS.units).toEqual({
            currency: 'AUD', currencyDisplay: 'narrowSymbol', temperature: 'celsius', altitude: 'ft', speed: 'kmh',
            distance: 'km', clock: '12h', dateOrder: 'DMY', kitchen: 'metric',
        });
        expect(Object.values(DEFAULTS.kiosk.cards).every(Boolean)).toBe(true);
        expect(DEFAULTS.kiosk.quietHours).toEqual({ enabled: false, start: '23:00', end: '06:30', dimLevel: 0.6, pauseFlyover: true });
    });

    it('keep what is stored and fall back field by field on anything damaged', () => {
        const stored = JSON.stringify({
            units: { currency: 'USD', temperature: 'kelvin', clock: '24h' },
            kiosk: { cards: { meals: false, pets: false }, quietHours: { enabled: true, start: '25:00', dimLevel: 2 } },
        });
        const prefs = parseHouseholdPreferences(stored);
        expect(prefs.units).toEqual({ ...DEFAULTS.units, currency: 'USD', clock: '24h' });
        expect(prefs.kiosk.cards).toEqual({ ...DEFAULTS.kiosk.cards, meals: false });
        expect(prefs.kiosk.quietHours).toEqual({ ...DEFAULTS.kiosk.quietHours, enabled: true });
        expect(parseHouseholdPreferences('{ not json')).toEqual(DEFAULTS);
    });

    it('merge a partial update', () => {
        const update = applyHouseholdPreferencesUpdate(DEFAULTS, {
            units: { currency: 'GBP', speed: 'both' },
            kiosk: { cards: { schedule: false }, quietHours: { enabled: true, start: '22:15', dimLevel: 0.456 } },
        });
        expect(update).toEqual({
            ok: true,
            preferences: {
                units: { ...DEFAULTS.units, currency: 'GBP', speed: 'both' },
                kiosk: {
                    cards: { ...DEFAULTS.kiosk.cards, schedule: false },
                    quietHours: { ...DEFAULTS.kiosk.quietHours, enabled: true, start: '22:15', dimLevel: 0.46 },
                },
            },
        });
        // The current preferences are never changed in place.
        expect(DEFAULTS.units.currency).toBe('AUD');
    });

    it('refuse an unknown value, naming the field', () => {
        expect(applyHouseholdPreferencesUpdate(DEFAULTS, { units: { currency: 'CHF' } })).toEqual({ ok: false, error: 'invalid_currency' });
        expect(applyHouseholdPreferencesUpdate(DEFAULTS, { units: { distance: 'league' } })).toEqual({ ok: false, error: 'invalid_distance' });
        expect(applyHouseholdPreferencesUpdate(DEFAULTS, { units: { colour: 'gold' } })).toEqual({ ok: false, error: 'invalid_units' });
        expect(applyHouseholdPreferencesUpdate(DEFAULTS, { kiosk: { cards: { pets: true } } })).toEqual({ ok: false, error: 'invalid_kiosk_card' });
        expect(applyHouseholdPreferencesUpdate(DEFAULTS, { kiosk: { cards: { meals: 'no' } } })).toEqual({ ok: false, error: 'invalid_kiosk_card' });
        expect(applyHouseholdPreferencesUpdate(DEFAULTS, { kiosk: { quietHours: { end: '6:30' } } })).toEqual({ ok: false, error: 'invalid_quiet_end' });
        expect(applyHouseholdPreferencesUpdate(DEFAULTS, { kiosk: { quietHours: { dimLevel: 0.95 } } })).toEqual({ ok: false, error: 'invalid_dim_level' });
        expect(applyHouseholdPreferencesUpdate(DEFAULTS, [])).toEqual({ ok: false, error: 'invalid_payload' });
    });

    it('includes routines card in Kiosk defaults and toggles it', () => {
        expect(DEFAULTS.kiosk.cards.routines).toBe(true);
        const updated = applyHouseholdPreferencesUpdate(DEFAULTS, { kiosk: { cards: { routines: false } } });
        expect(updated.ok).toBe(true);
        if (updated.ok) expect(updated.preferences.kiosk.cards.routines).toBe(false);
    });
});
