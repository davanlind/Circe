import { useCallback, useEffect, useRef, useState } from 'react';
import type {
    AircraftCategory,
    FlightAircraft,
    FlightAirport,
    FlightSimulationPreset,
    FlightTrackerSettings,
    FlightsSnapshot,
} from '@openfamily/shared';
import { api } from './api';
import { useWebSocketUpdates } from '../hooks/useWebSocketUpdates';
import { formatNumber } from '../i18n/format';

export type {
    AircraftCategory,
    FlightAircraft,
    FlightAirport,
    FlightSimulationPreset,
    FlightTrackerSettings,
    FlightsSnapshot,
};

// Client side of Circe's live overhead flight tracker (server/src/lib/flightTracker.ts).

export type FlightZone = 'alert' | 'browse';

export interface FlightFeed {
    snapshot: FlightsSnapshot | null;
    /** This device's clock when the snapshot arrived: dead reckoning starts here. */
    receivedAt: number;
    error: boolean;
    reload: () => Promise<void>;
    /** Shows an answer obtained elsewhere (a test flyover starts with one). */
    accept: (snapshot: FlightsSnapshot) => void;
}

/**
 * The aircraft around home, asked every `pollSeconds` (10 s) while `active`,
 * the tab is visible and there is something to follow: the tracker is on, or
 * a test flyover is crossing the sky. The server polls the ADS-B providers
 * only while such requests keep coming, so a hidden tab or a closed page
 * stops it. A change of settings or a new test flyover arrives over the
 * WebSocket and is fetched at once.
 */
export function useFlights(zone: FlightZone, active = true): FlightFeed {
    const [snapshot, setSnapshot] = useState<FlightsSnapshot | null>(null);
    const [receivedAt, setReceivedAt] = useState(0);
    const [error, setError] = useState(false);
    const busy = useRef(false);

    const accept = useCallback((next: FlightsSnapshot) => {
        setSnapshot(next);
        setReceivedAt(Date.now());
        setError(false);
    }, []);

    const reload = useCallback(async () => {
        if (busy.current) return;
        busy.current = true;
        try {
            const response = await api.get<{ success: boolean; data: FlightsSnapshot }>(`/api/flights?zone=${zone}`);
            if (response.success) accept(response.data);
        } catch {
            setError(true);
        } finally {
            busy.current = false;
        }
    }, [zone, accept]);

    useEffect(() => {
        if (active) void reload();
    }, [active, reload]);

    const following = active && (
        snapshot === null
        || snapshot.settings.enabled
        || snapshot.simulation.active
        || snapshot.aircraft.length > 0
    );
    const pollSeconds = snapshot?.pollSeconds ?? 10;

    useEffect(() => {
        if (!following) return undefined;
        const tick = () => {
            if (document.visibilityState === 'visible') void reload();
        };
        const timer = window.setInterval(tick, pollSeconds * 1000);
        document.addEventListener('visibilitychange', tick);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', tick);
        };
    }, [following, pollSeconds, reload]);

    useWebSocketUpdates('flights', () => {
        if (active) void reload();
    });

    return { snapshot, receivedAt, error, reload, accept };
}

// ── Formatting ────────────────────────────────────────────────────────────────

const FT_TO_M = 0.3048;
const KTS_TO_KMH = 1.852;

export const formatAltitude = (altitudeFt: number | null): string | null => {
    if (altitudeFt === null) return null;
    return `${formatNumber(Math.round(altitudeFt))} ft · ${formatNumber(Math.round(altitudeFt * FT_TO_M))} m`;
};

export const formatSpeed = (knots: number | null): string | null => {
    if (knots === null) return null;
    return `${formatNumber(Math.round(knots))} kn · ${formatNumber(Math.round(knots * KTS_TO_KMH))} km/h`;
};

export const formatDistance = (km: number): string =>
    km < 1 ? `${formatNumber(Math.round(km * 100) * 10)} m` : `${formatNumber(km, { maximumFractionDigits: 1 })} km`;

/** "MEL → SYD", "MEL →", "→ SYD", or null when the route is unknown. */
export const routeCodes = (aircraft: Pick<FlightAircraft, 'origin' | 'destination'>): string | null => {
    const { origin, destination } = aircraft;
    if (origin && destination) return `${origin.code} → ${destination.code}`;
    if (origin) return `${origin.code} →`;
    if (destination) return `→ ${destination.code}`;
    return null;
};

/** The eight points of the compass, as keys of flights:compass. */
export const COMPASS_POINTS = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'] as const;
export const compassPoint = (bearingDeg: number): typeof COMPASS_POINTS[number] =>
    COMPASS_POINTS[Math.round((((bearingDeg % 360) + 360) % 360) / 45) % 8];

// ── Dead reckoning ────────────────────────────────────────────────────────────

/**
 * Where the aircraft is `ageSec` seconds after its position report, in km
 * east and north of home: its reported position, carried along its track at
 * its ground speed.
 */
export const projectPosition = (aircraft: FlightAircraft, ageSec: number): { east: number; north: number } => {
    const bearing = (aircraft.bearingDeg * Math.PI) / 180;
    let east = aircraft.distanceKm * Math.sin(bearing);
    let north = aircraft.distanceKm * Math.cos(bearing);
    if (!aircraft.onGround && aircraft.groundSpeedKts && aircraft.trackDeg !== null) {
        const travelled = (aircraft.groundSpeedKts * KTS_TO_KMH / 3600) * Math.max(0, ageSec);
        const track = (aircraft.trackDeg * Math.PI) / 180;
        east += travelled * Math.sin(track);
        north += travelled * Math.cos(track);
    }
    return { east, north };
};

/** Seconds since the position report, now, on this device's clock. */
export const positionAge = (aircraft: FlightAircraft, receivedAt: number, now = Date.now()): number =>
    aircraft.positionAgeSec + Math.max(0, (now - receivedAt) / 1000);

// ── Sightings (Flights page, this browser session) ────────────────────────────

export interface FlightSighting {
    aircraft: FlightAircraft;
    firstSeen: number;
    lastSeen: number;
    closestKm: number;
}

const SIGHTINGS_KEY = 'circe_flight_sightings';
const MAX_SIGHTINGS = 24;

export const loadSightings = (): FlightSighting[] => {
    try {
        const raw = sessionStorage.getItem(SIGHTINGS_KEY);
        const parsed = raw ? (JSON.parse(raw) as FlightSighting[]) : [];
        return Array.isArray(parsed) ? parsed.filter((s) => s && s.aircraft && typeof s.firstSeen === 'number') : [];
    } catch {
        return [];
    }
};

/** Adds what is in the alert zone now to the session's sightings, newest first. */
export const recordSightings = (previous: FlightSighting[], aircraft: FlightAircraft[], now = Date.now()): FlightSighting[] => {
    const overhead = aircraft.filter((a) => a.inAlertZone);
    if (overhead.length === 0) return previous;
    const next = [...previous];
    for (const plane of overhead) {
        const index = next.findIndex((s) => s.aircraft.hex === plane.hex && now - s.lastSeen < 10 * 60_000);
        if (index >= 0) {
            const known = next[index];
            next[index] = {
                ...known,
                aircraft: { ...known.aircraft, ...plane },
                lastSeen: now,
                closestKm: Math.min(known.closestKm, plane.distanceKm),
            };
        } else {
            next.unshift({ aircraft: plane, firstSeen: now, lastSeen: now, closestKm: plane.distanceKm });
        }
    }
    const trimmed = next.sort((a, b) => b.firstSeen - a.firstSeen).slice(0, MAX_SIGHTINGS);
    try {
        sessionStorage.setItem(SIGHTINGS_KEY, JSON.stringify(trimmed));
    } catch {
        // Private mode or full storage: the list lives in memory only.
    }
    return trimmed;
};
