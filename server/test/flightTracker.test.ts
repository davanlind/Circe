import { afterEach, describe, expect, it } from 'vitest';
import {
    applyFlightSettingsUpdate,
    fetchNearbyAircraft,
    FLIGHT_TRACKER_DEFAULTS,
    flightsSnapshot,
    normalizeReadsbAircraft,
    parseFlightSettings,
    rateLimitRestMs,
    resetFlightTrackerForTests,
    setFlightFetcherForTests,
    simulatedAircraft,
    startSimulation,
} from '../src/lib/flightTracker';
import { categorize } from '../src/lib/flightData';

// The overhead flight tracker without the network or the database: the ADS-B
// providers and hexdb.io are answered here.

const HOME = { ...FLIGHT_TRACKER_DEFAULTS };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

// A Jetstar A320 about 1 km north-east of home, and a Cessna 20 km away.
const JETSTAR = {
    hex: '7c6b3d', flight: 'JST712  ', r: 'VH-VGV', t: 'A320', desc: 'AIRBUS A-320', ownOp: 'JETSTAR AIRWAYS PTY LIMITED',
    alt_baro: 4200, gs: 210.4, track: 331.5, baro_rate: -640, category: 'A3',
    lat: HOME.latitude + 0.006, lon: HOME.longitude + 0.007, seen_pos: 1.2,
};
const CESSNA = {
    hex: '7c1234', flight: 'VHJZQ', t: 'C172', alt_baro: 1500, gs: 95, track: 90, category: 'A1',
    lat: HOME.latitude - 0.18, lon: HOME.longitude, seen_pos: 0.4,
};

afterEach(() => {
    setFlightFetcherForTests(null);
    resetFlightTrackerForTests();
});

describe('flight tracker settings', () => {
    it('falls back to Noble Park and a 3 km zone, field by field', () => {
        expect(parseFlightSettings(null)).toEqual(HOME);
        expect(parseFlightSettings('not json')).toEqual(HOME);
        expect(parseFlightSettings(JSON.stringify({ latitude: 999, radiusKm: 5, enabled: false })))
            .toEqual({ ...HOME, radiusKm: 5, enabled: false });
    });

    it('accepts a partial update and refuses what is out of range', () => {
        const update = applyFlightSettingsUpdate(HOME, { latitude: '-37.81234567', radiusKm: 2 });
        expect(update).toEqual({ ok: true, settings: { ...HOME, latitude: -37.81235, radiusKm: 2 } });
        expect(applyFlightSettingsUpdate(HOME, { radiusKm: 0.1 })).toEqual({ ok: false, error: 'invalid_radius' });
        expect(applyFlightSettingsUpdate(HOME, { longitude: 200 })).toEqual({ ok: false, error: 'invalid_longitude' });
        expect(applyFlightSettingsUpdate(HOME, { enabled: 'yes' })).toEqual({ ok: false, error: 'invalid_enabled' });
        expect(applyFlightSettingsUpdate(HOME, [])).toEqual({ ok: false, error: 'invalid_payload' });
    });

    it('maps 8 km onto the flyover overlay unless told otherwise, up to the 25 km feed', () => {
        expect(HOME.overlayRadiusKm).toBe(8);
        expect(parseFlightSettings(JSON.stringify({ overlayRadiusKm: 40 })).overlayRadiusKm).toBe(8);
        expect(applyFlightSettingsUpdate(HOME, { overlayRadiusKm: '12' }))
            .toEqual({ ok: true, settings: { ...HOME, overlayRadiusKm: 12 } });
        expect(applyFlightSettingsUpdate(HOME, { overlayRadiusKm: 30 })).toEqual({ ok: false, error: 'invalid_overlay_radius' });
    });

    it('keeps the overlay look at today\'s size, a 500 ft floor and a slim peeking card unless told otherwise', () => {
        expect(HOME.overlay).toEqual({
            aircraftScale: 1, aircraftOpacity: 1, minAltitudeFt: 500, showCallsign: true,
            cardSize: 'compact', cardDisplay: 'peek', cardDurationSec: 10,
        });
        // A damaged field falls back alone; settings saved before the overlay existed get the defaults.
        expect(parseFlightSettings(JSON.stringify({ overlay: { aircraftScale: 9, cardSize: 'large' } })).overlay)
            .toEqual({ ...HOME.overlay, cardSize: 'large' });
        expect(parseFlightSettings(JSON.stringify({ radiusKm: 4 })).overlay).toEqual(HOME.overlay);
    });

    it('merges a partial overlay update and refuses what is out of range', () => {
        const update = applyFlightSettingsUpdate(HOME, { overlay: { aircraftScale: '2.5', cardDisplay: 'timed', cardDurationSec: 30 } });
        expect(update).toEqual({
            ok: true,
            settings: { ...HOME, overlay: { ...HOME.overlay, aircraftScale: 2.5, cardDisplay: 'timed', cardDurationSec: 30 } },
        });
        expect(applyFlightSettingsUpdate(HOME, { overlay: { aircraftScale: 0.4 } })).toEqual({ ok: false, error: 'invalid_aircraft_scale' });
        expect(applyFlightSettingsUpdate(HOME, { overlay: { aircraftScale: 4.1 } })).toEqual({ ok: false, error: 'invalid_aircraft_scale' });
        expect(applyFlightSettingsUpdate(HOME, { overlay: { aircraftOpacity: 0.1 } })).toEqual({ ok: false, error: 'invalid_aircraft_opacity' });
        expect(applyFlightSettingsUpdate(HOME, { overlay: { minAltitudeFt: -1 } })).toEqual({ ok: false, error: 'invalid_min_altitude' });
        expect(applyFlightSettingsUpdate(HOME, { overlay: { showCallsign: 'no' } })).toEqual({ ok: false, error: 'invalid_show_callsign' });
        expect(applyFlightSettingsUpdate(HOME, { overlay: { cardSize: 'huge' } })).toEqual({ ok: false, error: 'invalid_card_size' });
        expect(applyFlightSettingsUpdate(HOME, { overlay: { cardDisplay: 'always' } })).toEqual({ ok: false, error: 'invalid_card_display' });
        expect(applyFlightSettingsUpdate(HOME, { overlay: { cardDurationSec: 61 } })).toEqual({ ok: false, error: 'invalid_card_duration' });
        expect(applyFlightSettingsUpdate(HOME, { overlay: { cardDurationSec: 4.5 } })).toEqual({ ok: false, error: 'invalid_card_duration' });
        expect(applyFlightSettingsUpdate(HOME, { overlay: [] })).toEqual({ ok: false, error: 'invalid_overlay' });
    });
});

describe('the ADS-B feed', () => {
    it('reads a readsb aircraft and drops stale or position-less ones', () => {
        expect(normalizeReadsbAircraft(JETSTAR)).toMatchObject({
            hex: '7c6b3d', callsign: 'JST712', registration: 'VH-VGV', typeCode: 'A320',
            altitudeFt: 4200, onGround: false, groundSpeedKts: 210.4, trackDeg: 331.5, emitterCategory: 'A3',
        });
        expect(normalizeReadsbAircraft({ ...JETSTAR, alt_baro: 'ground' })).toMatchObject({ onGround: true, altitudeFt: 0 });
        expect(normalizeReadsbAircraft({ ...JETSTAR, seen_pos: 120 })).toBeNull();
        expect(normalizeReadsbAircraft({ hex: 'abc123' })).toBeNull();
        // Airport vehicles transmit too.
        expect(normalizeReadsbAircraft({ ...JETSTAR, t: 'GND', alt_baro: 'ground' })).toBeNull();
        expect(normalizeReadsbAircraft({ ...JETSTAR, category: 'C2' })).toBeNull();
    });

    it('falls back to the next provider on a 429 and leaves the first one alone for 15 to 30 s', async () => {
        const asked: string[] = [];
        setFlightFetcherForTests(async (url) => {
            asked.push(new URL(url).host);
            return url.includes('adsb.fi') ? json({}, 429) : json({ ac: [JETSTAR] });
        });
        const first = await fetchNearbyAircraft(HOME.latitude, HOME.longitude, 25);
        expect(first?.source).toBe('adsb.one');
        expect(first?.aircraft).toHaveLength(1);
        const second = await fetchNearbyAircraft(HOME.latitude, HOME.longitude, 25);
        expect(second?.source).toBe('adsb.one');
        expect(asked).toEqual(['opendata.adsb.fi', 'api.adsb.one', 'api.adsb.one']);
    });

    it('rests 15 to 30 s after a 429, longer when asked, never past 2 minutes', () => {
        expect(rateLimitRestMs(null, () => 0)).toBe(15_000);
        expect(rateLimitRestMs(null, () => 1)).toBe(30_000);
        expect(rateLimitRestMs('45', () => 0)).toBe(45_000);
        expect(rateLimitRestMs('3600', () => 0)).toBe(120_000);
    });

    it('draws heavies, airliners, light aircraft and helicopters apart', () => {
        expect(categorize('A5', null)).toBe('heavy');
        expect(categorize(null, 'A388')).toBe('heavy');
        expect(categorize('A3', 'B738')).toBe('narrowbody');
        expect(categorize('A1', null)).toBe('light');
        expect(categorize(null, 'C172')).toBe('light');
        expect(categorize('A7', null)).toBe('helicopter');
        expect(categorize(null, 'EC35')).toBe('helicopter');
        expect(categorize(null, null)).toBe('unknown');
        expect(categorize('A0', null)).toBe('unknown');
        expect(categorize('A3', null)).toBe('narrowbody');
    });
});

describe('the snapshot', () => {
    it('describes what is overhead with hexdb.io and keeps the rest in the browse list', async () => {
        const hexdb: string[] = [];
        setFlightFetcherForTests(async (url) => {
            if (url.includes('hexdb.io')) {
                hexdb.push(new URL(url).pathname);
                if (url.endsWith('/aircraft/7c6b3d')) {
                    return json({ registration: 'VH-VGV', manufacturer: 'Airbus', type: 'A320 232', icao_type_code: 'A320', registered_owner: 'Jetstar Airways', operator_flag_code: 'JST' });
                }
                if (url.endsWith('/routes/JST712')) {
                    return json({ origin: { icao: 'YMHB', iata: 'HBA', name: 'Hobart International Airport' }, destination: 'YMML' });
                }
                if (url.endsWith('/airports/YMML')) return json({ icao: 'YMML', iata: 'MEL', name: 'Melbourne Airport' });
                return json({}, 404);
            }
            return json({ ac: [JETSTAR, CESSNA] });
        });

        const snapshot = await flightsSnapshot('family-1', HOME, 'browse');
        expect(snapshot.status).toBe('ok');
        expect(snapshot.source).toBe('adsb.fi');
        expect(snapshot.aircraft.map((a) => a.callsign)).toEqual(['JST712', 'VHJZQ']);
        const [jetstar, cessna] = snapshot.aircraft;
        expect(jetstar).toMatchObject({
            airline: 'Jetstar', aircraftType: 'Airbus A320', inAlertZone: true, category: 'narrowbody',
            origin: { code: 'HBA', name: 'Hobart International Airport' },
            destination: { code: 'MEL', icao: 'YMML', name: 'Melbourne Airport' },
        });
        expect(jetstar.distanceKm).toBeGreaterThan(0.5);
        expect(jetstar.distanceKm).toBeLessThan(1.5);
        // A private callsign gets no airline, and lies outside the alert zone.
        expect(cessna).toMatchObject({ airline: null, aircraftType: 'Cessna 172 Skyhawk', inAlertZone: false, category: 'light' });

        const alert = await flightsSnapshot('family-1', HOME, 'alert');
        expect(alert.aircraft.map((a) => a.callsign)).toEqual(['JST712']);
        // Each hex, callsign and airport is asked once.
        expect(hexdb.filter((path) => path.endsWith('/aircraft/7c6b3d'))).toHaveLength(1);
        expect(hexdb.filter((path) => path.endsWith('/routes/JST712'))).toHaveLength(1);
        expect(hexdb.filter((path) => path.endsWith('/airports/YMML'))).toHaveLength(1);
    });

    it('asks nobody while the tracker is off, and still shows a test flyover', async () => {
        let calls = 0;
        setFlightFetcherForTests(async () => { calls += 1; return json({ ac: [] }); });
        const off = { ...HOME, enabled: false };
        expect((await flightsSnapshot('family-2', off, 'alert')).status).toBe('disabled');

        const simulation = startSimulation('family-2', 'qantas-738', off);
        expect(simulation).not.toBeNull();
        // Halfway through, the Qantas 737 is a few hundred metres from home.
        const midway = simulatedAircraft(simulation!, (simulation!.startedAt + simulation!.endsAt) / 2, off.radiusKm);
        expect(midway).toMatchObject({ callsign: 'QFA401', inAlertZone: true, altitudeFt: 4200, simulated: true });
        expect(midway.distanceKm).toBeLessThan(0.5);
        expect(simulatedAircraft(simulation!, simulation!.startedAt, off.radiusKm).inAlertZone).toBe(false);

        const snapshot = await flightsSnapshot('family-2', off, 'browse');
        expect(snapshot.simulation).toMatchObject({ active: true, presetId: 'qantas-738' });
        expect(snapshot.aircraft[0]).toMatchObject({ callsign: 'QFA401', origin: { code: 'MEL' }, destination: { code: 'SYD' } });
        expect(startSimulation('family-2', 'zeppelin', off)).toBeNull();
        expect(calls).toBe(0);
    });
});
