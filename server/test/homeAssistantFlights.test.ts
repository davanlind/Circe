import { afterEach, describe, expect, it } from 'vitest';
import {
    FLIGHT_TRACKER_DEFAULTS,
    flightsSnapshot,
    resetFlightTrackerForTests,
    setFlightFetcherForTests,
} from '../src/lib/flightTracker';
import {
    HOME_ASSISTANT_SOURCE,
    normalizeFr24Flight,
    parseHomeAssistantFlights,
} from '../src/lib/homeAssistantFlights';

// Flightradar24 through Home Assistant, without Home Assistant: the sensor's
// state is answered here.

const HOME = { ...FLIGHT_TRACKER_DEFAULTS };
const LINK = { baseUrl: 'http://homeassistant.test:8123', token: 'test-token' };

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// A Qantas 737 about 2 km north of home, as the integration lists it.
const QANTAS = {
    id: '3a5f2c11',
    flight_number: 'QF401',
    callsign: 'QFA401',
    aircraft_registration: 'VH-VXA',
    aircraft_model: 'Boeing 737-838',
    aircraft_code: 'B738',
    aircraft_icao_24bit: '7C6B2D',
    airline: 'Qantas Airways',
    airline_short: 'Qantas',
    airport_origin_name: 'Melbourne Airport',
    airport_origin_code_iata: 'MEL',
    airport_origin_code_icao: 'YMML',
    airport_origin_city: 'Melbourne',
    airport_destination_name: 'Sydney Kingsford Smith Airport',
    airport_destination_code_iata: 'SYD',
    airport_destination_code_icao: 'YSSY',
    latitude: HOME.latitude + 0.018,
    longitude: HOME.longitude,
    altitude: 4200,
    ground_speed: 210,
    heading: 52,
    vertical_speed: 1800,
    on_ground: 0,
    distance: 2.0,
};

// A light aircraft parked at Moorabbin.
const PARKED = {
    id: '3a5f2c99', callsign: 'VHJZQ', aircraft_code: 'C172', aircraft_model: 'Cessna 172',
    latitude: HOME.latitude - 0.02, longitude: HOME.longitude, altitude: 0, ground_speed: 0, heading: 180, on_ground: 1,
};

const sensor = (flights: unknown[], updatedSecondsAgo = 4, now = Date.now()) => ({
    entity_id: 'sensor.flightradar24_current_in_area',
    state: String(flights.length),
    attributes: { flights },
    last_updated: new Date(now - updatedSecondsAgo * 1000).toISOString(),
});

afterEach(() => {
    setFlightFetcherForTests(null);
    resetFlightTrackerForTests();
});

describe('normalizeFr24Flight', () => {
    it('keeps the identity, units and route Flightradar24 gives', () => {
        const raw = normalizeFr24Flight(QANTAS, 4)!;
        expect(raw.hex).toBe('7c6b2d');
        expect(raw.callsign).toBe('QFA401');
        expect(raw.typeCode).toBe('B738');
        expect(raw.altitudeFt).toBe(4200);
        expect(raw.groundSpeedKts).toBe(210);
        expect(raw.trackDeg).toBe(52);
        expect(raw.onGround).toBe(false);
        expect(raw.positionAgeSec).toBe(4);
        expect(raw.details).toEqual({
            flightNumber: 'QF401',
            airline: 'Qantas',
            aircraftType: 'Boeing 737-838',
            origin: { code: 'MEL', iata: 'MEL', icao: 'YMML', name: 'Melbourne Airport' },
            destination: { code: 'SYD', iata: 'SYD', icao: 'YSSY', name: 'Sydney Kingsford Smith Airport' },
        });
    });

    it('falls back to the Flightradar24 id and reads on_ground', () => {
        const raw = normalizeFr24Flight(PARKED, 0)!;
        expect(raw.hex).toBe('fr24-3a5f2c99');
        expect(raw.onGround).toBe(true);
        expect(raw.altitudeFt).toBe(0);
        expect(raw.details?.flightNumber).toBeNull();
    });

    it('refuses an entry without a position', () => {
        expect(normalizeFr24Flight({ ...QANTAS, latitude: null }, 0)).toBeNull();
        expect(normalizeFr24Flight('QF401', 0)).toBeNull();
    });
});

describe('parseHomeAssistantFlights', () => {
    it('dates the positions from the state update', () => {
        const now = Date.now();
        const read = parseHomeAssistantFlights(sensor([QANTAS, PARKED], 12, now), now);
        expect(read.ok).toBe(true);
        if (!read.ok) return;
        expect(read.aircraft).toHaveLength(2);
        expect(read.aircraft[0].positionAgeSec).toBe(12);
    });

    it('calls a sensor that stopped updating stale, but not an empty sky', () => {
        const now = Date.now();
        expect(parseHomeAssistantFlights(sensor([QANTAS], 600, now), now)).toEqual({ ok: false, reason: 'stale' });
        expect(parseHomeAssistantFlights(sensor([], 600, now), now)).toMatchObject({ ok: true, aircraft: [] });
    });

    it('refuses a state without a flights attribute', () => {
        expect(parseHomeAssistantFlights({ state: '0', attributes: {} })).toEqual({ ok: false, reason: 'bad_payload' });
    });
});

describe('flightsSnapshot with Home Assistant', () => {
    it('reads Flightradar24 through Home Assistant first, with no hexdb lookup', async () => {
        const asked: string[] = [];
        setFlightFetcherForTests(async (url, init) => {
            asked.push(url);
            if (url.startsWith(LINK.baseUrl)) {
                expect(new Headers(init.headers).get('Authorization')).toBe(`Bearer ${LINK.token}`);
                return json(sensor([QANTAS]));
            }
            return json({ ac: [] });
        });
        const snapshot = await flightsSnapshot('family-ha', HOME, 'browse', LINK);
        expect(snapshot.source).toBe(HOME_ASSISTANT_SOURCE);
        expect(snapshot.status).toBe('ok');
        const plane = snapshot.aircraft[0];
        expect(plane.flightNumber).toBe('QF401');
        expect(plane.airline).toBe('Qantas');
        expect(plane.aircraftType).toBe('Boeing 737-838');
        expect(plane.origin?.code).toBe('MEL');
        expect(plane.category).toBe('narrowbody');
        expect(asked.every((url) => url.startsWith(LINK.baseUrl))).toBe(true);
    });

    it('falls back to the ADS-B feeds when the sensor is missing', async () => {
        setFlightFetcherForTests(async (url) => {
            if (url.startsWith(LINK.baseUrl)) return json({ message: 'Entity not found.' }, 404);
            if (url.includes('adsb.fi')) return json({ ac: [] });
            return json({}, 404);
        });
        const snapshot = await flightsSnapshot('family-ha-missing', HOME, 'browse', LINK);
        expect(snapshot.source).toBe('adsb.fi');
    });
});
