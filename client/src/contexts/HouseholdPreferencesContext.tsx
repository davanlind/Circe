import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { HouseholdPreferences, HouseholdPreferencesUpdate } from '@openfamily/shared';
import { api } from '../lib/api';
import { DEFAULT_PREFERENCES, setActiveUnits } from '../lib/units';
import { useWebSocketUpdates } from '../hooks/useWebSocketUpdates';
import { useAuth } from './AuthContext';

/**
 * The family's household preferences (units, currency, Kiosk cards, quiet
 * hours), shared by every screen: loaded once signed in, kept on this device
 * so the Kiosk wakes up in the right units before the server answers, and
 * reloaded whenever a parent changes them anywhere (WebSocket "household").
 *
 * The active units are handed to lib/units.ts during render, so formatCurrency,
 * formatTime and datePattern called by any page already use them.
 */

const CACHE_KEY = 'circe_household_prefs';

const cached = (): HouseholdPreferences => {
    try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as HouseholdPreferences;
            if (parsed?.units && parsed?.kiosk?.cards && parsed.kiosk.quietHours) {
                return {
                    units: { ...DEFAULT_PREFERENCES.units, ...parsed.units },
                    kiosk: {
                        cards: { ...DEFAULT_PREFERENCES.kiosk.cards, ...parsed.kiosk.cards },
                        quietHours: { ...DEFAULT_PREFERENCES.kiosk.quietHours, ...parsed.kiosk.quietHours },
                    },
                };
            }
        }
    } catch {
        // Storage blocked or damaged: the defaults until the server answers.
    }
    return DEFAULT_PREFERENCES;
};

const remember = (prefs: HouseholdPreferences) => {
    try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(prefs));
    } catch {
        // Private mode: kept in memory only.
    }
};

/** A partial update merged locally the way the server merges it. */
const merge = (prefs: HouseholdPreferences, update: HouseholdPreferencesUpdate): HouseholdPreferences => ({
    units: { ...prefs.units, ...update.units },
    kiosk: {
        cards: { ...prefs.kiosk.cards, ...update.kiosk?.cards },
        quietHours: { ...prefs.kiosk.quietHours, ...update.kiosk?.quietHours },
    },
});

interface HouseholdPreferencesValue {
    preferences: HouseholdPreferences;
    /** The server has answered at least once (otherwise: this device's copy, or the defaults). */
    loaded: boolean;
    /** Parents only; applied at once, undone if the server refuses. */
    save: (update: HouseholdPreferencesUpdate) => Promise<void>;
}

const HouseholdPreferencesContext = createContext<HouseholdPreferencesValue>({
    preferences: DEFAULT_PREFERENCES,
    loaded: false,
    save: async () => undefined,
});

export const HouseholdPreferencesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { isAuthenticated } = useAuth();
    const [preferences, setPreferences] = useState<HouseholdPreferences>(cached);
    const [loaded, setLoaded] = useState(false);

    // Before the children render, so they format in these units.
    setActiveUnits(preferences.units);

    const accept = useCallback((next: HouseholdPreferences) => {
        setPreferences(next);
        remember(next);
        setLoaded(true);
    }, []);

    const reload = useCallback(async () => {
        try {
            const response = await api.get<{ success: boolean; data: HouseholdPreferences }>('/api/household/preferences');
            if (response.success && response.data?.units) accept(response.data);
        } catch {
            // Offline or an older server: keep what this device has.
        }
    }, [accept]);

    useEffect(() => {
        if (isAuthenticated) void reload();
    }, [isAuthenticated, reload]);

    useWebSocketUpdates('household', () => {
        if (isAuthenticated) void reload();
    });

    const save = useCallback(async (update: HouseholdPreferencesUpdate) => {
        const before = preferences;
        setPreferences(merge(before, update));
        try {
            const response = await api.put<{ success: boolean; data: HouseholdPreferences }>('/api/household/preferences', update);
            if (response.success && response.data?.units) accept(response.data);
        } catch (error) {
            setPreferences(before);
            throw error;
        }
    }, [preferences, accept]);

    const value = useMemo(() => ({ preferences, loaded, save }), [preferences, loaded, save]);
    return <HouseholdPreferencesContext.Provider value={value}>{children}</HouseholdPreferencesContext.Provider>;
};

export const useHouseholdPreferences = (): HouseholdPreferencesValue => useContext(HouseholdPreferencesContext);

/** The family's units; re-renders the caller when they change. */
export const useUnits = () => useHouseholdPreferences().preferences.units;
