import type { FlightCardDisplay, FlightCardSize, FlightOverlaySettings } from '@openfamily/shared';

export type { FlightCardDisplay, FlightCardSize, FlightOverlaySettings };

/**
 * The flyover overlay's look and the flight card's timing (shared/src/flights.ts),
 * as Settings offers them. Mirrors server/src/lib/flightTracker.ts, which
 * validates and stores them with the rest of the tracker's settings.
 */

export const FLIGHT_OVERLAY_DEFAULTS: Readonly<FlightOverlaySettings> = {
    aircraftScale: 1,
    aircraftOpacity: 1,
    minAltitudeFt: 500,
    showCallsign: true,
    cardSize: 'compact',
    cardDisplay: 'peek',
    cardDurationSec: 10,
};

export const OVERLAY_LIMITS = {
    aircraftScale: { min: 0.5, max: 4, step: 0.1 },
    aircraftOpacity: { min: 0.2, max: 1, step: 0.05 },
    minAltitudeFt: { min: 0, max: 10_000, step: 100 },
    cardDurationSec: { min: 3, max: 60, step: 1 },
} as const;

export const CARD_SIZES: readonly FlightCardSize[] = ['compact', 'medium', 'large'];
export const CARD_DISPLAYS: readonly FlightCardDisplay[] = ['peek', 'timed', 'overhead', 'dismiss', 'tap'];

/** How long `peek` shows the card by itself (ms). */
export const PEEK_MS = 5_000;

/**
 * How long an automatic card stays, in ms; null when it stays for as long as
 * something else decides (the aircraft overhead, a tap on ×).
 */
export const autoCardDuration = (overlay: FlightOverlaySettings): number | null => {
    if (overlay.cardDisplay === 'peek') return PEEK_MS;
    if (overlay.cardDisplay === 'timed') return overlay.cardDurationSec * 1000;
    return null;
};

/** The stored overlay settings, completed (an older server answers without them). */
export const overlayOf = (overlay: Partial<FlightOverlaySettings> | undefined | null): FlightOverlaySettings =>
    ({ ...FLIGHT_OVERLAY_DEFAULTS, ...(overlay ?? {}) });
