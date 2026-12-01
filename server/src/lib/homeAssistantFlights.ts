import type { FlightAirport } from '@openfamily/shared';
import type { RawAircraft } from './flightTracker';

/**
 * Flightradar24 through Home Assistant: the "current in area" sensor of the
 * AlexandrErohin/home-assistant-flightradar24 integration. Its `flights`
 * attribute lists every aircraft Home Assistant's own Flightradar24 poll found
 * around its configured point, already described (airline, model, route), so
 * these aircraft need no hexdb.io lookup.
 *
 * This file only reads the sensor's state. Asking Home Assistant for it
 * (GET /api/states/<entity> with the family's long-lived token, from the
 * Home Assistant integration on the Integrations page) is flightTracker's job,
 * and finding the family's connection is routes/flights.ts's.
 *
 * Units, per the integration's README: altitude in feet, ground_speed in
 * knots, heading in degrees, on_ground 0 (in the air) or 1 (on the ground).
 */

/** The integration's stable entity id (a second config entry gets `_2`). */
export const HOME_ASSISTANT_FLIGHTS_ENTITY = 'sensor.flightradar24_current_in_area';

/** The name the snapshot gives this source. */
export const HOME_ASSISTANT_SOURCE = 'Flightradar24 (Home Assistant)';

/**
 * Positions older than this, while the sensor still lists aircraft, mean the
 * integration has stopped updating: the ADS-B providers answer instead. It
 * polls every 20 s by default and allows up to a minute or more.
 */
export const HOME_ASSISTANT_MAX_AGE_SEC = 150;

const MAX_FLIGHTS = 250;

/** The family's Home Assistant, as the Integrations page saved it. */
export interface HomeAssistantLink {
    /** No trailing slash ("http://homeassistant.local:8123"). */
    baseUrl: string;
    token: string;
}

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** A number, or a string holding one (template sensors sometimes stringify). */
const numberOf = (value: unknown): number | null => {
    if (isFiniteNumber(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
    return null;
};

const text = (value: unknown, max = 80): string | null =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

const code = (value: unknown, length: number): string | null => {
    const found = text(value, 8)?.toUpperCase() ?? null;
    return found && found.length === length && /^[A-Z0-9]+$/.test(found) ? found : null;
};

const round = (value: number, digits: number): number => {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
};

/** An airport from a flight's `airport_origin_*` or `airport_destination_*` fields. */
const airportOf = (flight: Record<string, unknown>, side: 'origin' | 'destination'): FlightAirport | null => {
    const iata = code(flight[`airport_${side}_code_iata`], 3);
    const icao = code(flight[`airport_${side}_code_icao`], 4);
    const shown = iata ?? icao;
    if (!shown) return null;
    return {
        code: shown,
        iata,
        icao,
        name: text(flight[`airport_${side}_name`]) ?? text(flight[`airport_${side}_city`]),
    };
};

/** "QF401" from flight_number, tidied; null when Flightradar24 has none (private flights). */
const flightNumberOf = (value: unknown): string | null => {
    const found = text(value, 12)?.toUpperCase().replace(/\s+/g, '') ?? null;
    return found && /^[A-Z0-9]{2,10}$/.test(found) ? found : null;
};

/** One item of the sensor's `flights` attribute, as the tracker's raw aircraft. */
export const normalizeFr24Flight = (entry: unknown, positionAgeSec: number): RawAircraft | null => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const flight = entry as Record<string, unknown>;
    const lat = numberOf(flight.latitude);
    const lon = numberOf(flight.longitude);
    if (lat === null || lon === null || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

    // The ICAO 24-bit address when Flightradar24 knows it (it is what the
    // ADS-B providers key on too), else Flightradar24's own flight id.
    const icao24 = text(flight.aircraft_icao_24bit, 8)?.toLowerCase() ?? null;
    const fr24Id = text(flight.id, 16)?.toLowerCase().replace(/[^0-9a-z]/g, '') ?? null;
    const hex = icao24 && /^[0-9a-f]{6}$/.test(icao24) ? icao24 : fr24Id ? `fr24-${fr24Id}` : null;
    if (!hex) return null;

    const onGround = flight.on_ground === 1 || flight.on_ground === true || flight.on_ground === '1';
    const altitude = numberOf(flight.altitude);
    const speed = numberOf(flight.ground_speed);
    const heading = numberOf(flight.heading);
    const verticalSpeed = numberOf(flight.vertical_speed);
    const model = text(flight.aircraft_model);

    return {
        hex,
        callsign: text(flight.callsign, 10)?.toUpperCase().replace(/\s+/g, '') || null,
        registration: text(flight.aircraft_registration, 12),
        typeCode: text(flight.aircraft_code, 6)?.toUpperCase() ?? null,
        description: model,
        operator: null,
        altitudeFt: onGround ? 0 : altitude === null ? null : Math.round(altitude),
        onGround,
        groundSpeedKts: speed === null || speed < 0 ? null : round(speed, 1),
        trackDeg: heading === null ? null : round(((heading % 360) + 360) % 360, 1),
        verticalRateFpm: verticalSpeed === null ? null : Math.round(verticalSpeed),
        lat,
        lon,
        emitterCategory: null,
        positionAgeSec: round(Math.max(0, positionAgeSec), 1),
        details: {
            flightNumber: flightNumberOf(flight.flight_number),
            // airline_short is the everyday name ("Qantas"), airline the legal one.
            airline: text(flight.airline_short) ?? text(flight.airline),
            aircraftType: model,
            origin: airportOf(flight, 'origin'),
            destination: airportOf(flight, 'destination'),
        },
    };
};

export type HomeAssistantFlightsRead =
    | { ok: true; aircraft: RawAircraft[]; ageSec: number }
    | { ok: false; reason: 'bad_payload' | 'stale' };

/**
 * The body of GET /api/states/sensor.flightradar24_current_in_area. The
 * positions are as old as the state's last update (Home Assistant rewrites the
 * attribute on every Flightradar24 poll that moved anything).
 */
export const parseHomeAssistantFlights = (body: unknown, now: number = Date.now()): HomeAssistantFlightsRead => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, reason: 'bad_payload' };
    const state = body as Record<string, unknown>;
    const attributes = state.attributes as Record<string, unknown> | undefined;
    const flights = attributes && Array.isArray(attributes.flights) ? attributes.flights : null;
    if (!flights) return { ok: false, reason: 'bad_payload' };

    const updated = Date.parse(text(state.last_updated, 40) ?? text(state.last_changed, 40) ?? '');
    const ageSec = Number.isFinite(updated) ? Math.max(0, (now - updated) / 1000) : 0;
    if (flights.length > 0 && ageSec > HOME_ASSISTANT_MAX_AGE_SEC) return { ok: false, reason: 'stale' };

    const aircraft = flights
        .map((flight) => normalizeFr24Flight(flight, ageSec))
        .filter((item): item is RawAircraft => item !== null)
        .slice(0, MAX_FLIGHTS);
    return { ok: true, aircraft, ageSec: round(ageSec, 1) };
};
