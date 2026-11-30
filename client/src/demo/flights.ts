// The static demo's flight tracker (mirrors server/src/lib/flightTracker.ts):
// two aircraft in the wider sky and the same test flyovers as the server, so
// the Kiosk overlay and the Flights page can be shown without a backend.
import type {
    AircraftCategory,
    FlightAircraft,
    FlightAirport,
    FlightSimulationPreset,
    FlightTrackerSettings,
    FlightsSnapshot,
} from '@openfamily/shared';

type Json = Record<string, unknown>;

let settings: FlightTrackerSettings = { enabled: true, latitude: -37.9667, longitude: 145.1833, radiusKm: 3 };
let simulation: { preset: Preset; startedAt: number; endsAt: number; pathKm: number; offsetKm: number } | null = null;

const KTS_TO_KM_PER_SEC = 1.852 / 3600;
const airport = (iata: string, icao: string, name: string): FlightAirport => ({ code: iata, iata, icao, name });
const MEL = airport('MEL', 'YMML', 'Melbourne Airport');
const SYD = airport('SYD', 'YSSY', 'Sydney Kingsford Smith Airport');
const DXB = airport('DXB', 'OMDB', 'Dubai International Airport');
const MBW = airport('MBW', 'YMMB', 'Moorabbin Airport');
const MEB = airport('MEB', 'YMEN', 'Essendon Fields Airport');
const HBA = airport('HBA', 'YMHB', 'Hobart International Airport');

interface Preset extends FlightSimulationPreset {
    typeCode: string; registration: string; altitudeFt: number; groundSpeedKts: number; trackDeg: number;
    from: FlightAirport; to: FlightAirport | null;
}

const preset = (
    id: string, callsign: string, airline: string, aircraftType: string, category: AircraftCategory,
    typeCode: string, registration: string, altitudeFt: number, groundSpeedKts: number, trackDeg: number,
    from: FlightAirport, to: FlightAirport | null,
): Preset => ({
    id, callsign, airline, aircraftType, category, origin: from.code, destination: to?.code ?? '',
    typeCode, registration, altitudeFt, groundSpeedKts, trackDeg, from, to,
});

const PRESETS: Preset[] = [
    preset('qantas-738', 'QFA401', 'Qantas', 'Boeing 737-800', 'narrowbody', 'B738', 'VH-VXA', 4200, 210, 52, MEL, SYD),
    preset('emirates-a388', 'UAE408', 'Emirates', 'Airbus A380-800', 'heavy', 'A388', 'A6-EUA', 4200, 180, 318, DXB, MEL),
    preset('cessna-172', 'VHSIM', '', 'Cessna 172 Skyhawk', 'light', 'C172', 'VH-SIM', 1500, 105, 245, MBW, MBW),
    preset('helicopter', 'VHSIH', '', 'Airbus H135', 'helicopter', 'EC35', 'VH-SIH', 1200, 110, 160, MEB, null),
];

const plane = (fields: Partial<FlightAircraft> & Pick<FlightAircraft, 'hex' | 'distanceKm' | 'bearingDeg' | 'category'>): FlightAircraft => ({
    callsign: null, airline: null, aircraftType: null, typeCode: null, registration: null, altitudeFt: null,
    onGround: false, groundSpeedKts: null, trackDeg: null, verticalRateFpm: null, positionAgeSec: 1,
    origin: null, destination: null, inAlertZone: false, simulated: false,
    ...fields,
});

/** The sky the demo always has: a Jetstar arrival and a training Cessna. */
const background = (): FlightAircraft[] => [
    plane({
        hex: '7c6b3d', callsign: 'JST712', airline: 'Jetstar', aircraftType: 'Airbus A320', typeCode: 'A320',
        registration: 'VH-VGV', altitudeFt: 9800, groundSpeedKts: 285, trackDeg: 318, verticalRateFpm: -1400,
        distanceKm: 14.2, bearingDeg: 152, category: 'narrowbody', origin: HBA, destination: MEL,
    }),
    plane({
        hex: '7c1234', callsign: 'VHJZQ', aircraftType: 'Cessna 172 Skyhawk', typeCode: 'C172',
        altitudeFt: 1500, groundSpeedKts: 95, trackDeg: 205, distanceKm: 8.4, bearingDeg: 250, category: 'light',
    }),
];

const simulated = (now: number): FlightAircraft | null => {
    if (!simulation) return null;
    if (now >= simulation.endsAt) {
        simulation = null;
        return null;
    }
    const { preset: chosen } = simulation;
    const along = -simulation.pathKm / 2 + chosen.groundSpeedKts * KTS_TO_KM_PER_SEC * ((now - simulation.startedAt) / 1000);
    const heading = (chosen.trackDeg * Math.PI) / 180;
    const east = Math.sin(heading) * along + Math.cos(heading) * simulation.offsetKm;
    const north = Math.cos(heading) * along - Math.sin(heading) * simulation.offsetKm;
    const distanceKm = Math.hypot(east, north);
    return plane({
        hex: `sim-${chosen.id}`, callsign: chosen.callsign, airline: chosen.airline || null, aircraftType: chosen.aircraftType,
        typeCode: chosen.typeCode, registration: chosen.registration, altitudeFt: chosen.altitudeFt,
        groundSpeedKts: chosen.groundSpeedKts, trackDeg: chosen.trackDeg, distanceKm,
        bearingDeg: ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360, positionAgeSec: 0,
        origin: chosen.from, destination: chosen.to, category: chosen.category,
        inAlertZone: distanceKm <= settings.radiusKm, simulated: true,
    });
};

const snapshot = (zone: string): FlightsSnapshot => {
    const now = Date.now();
    const sim = simulated(now);
    let aircraft = [...(settings.enabled ? background() : []), ...(sim ? [sim] : [])]
        .sort((a, b) => a.distanceKm - b.distanceKm);
    if (zone === 'alert') aircraft = aircraft.filter((a) => a.inAlertZone);
    return {
        settings,
        browseRadiusKm: 25,
        aircraft,
        fetchedAt: new Date(now).toISOString(),
        source: settings.enabled ? 'demo' : sim ? 'simulation' : null,
        status: settings.enabled ? 'ok' : 'disabled',
        pollSeconds: 10,
        simulation: {
            active: Boolean(simulation),
            endsAt: simulation ? new Date(simulation.endsAt).toISOString() : null,
            presetId: simulation?.preset.id ?? null,
        },
        simulationPresets: PRESETS.map(({ id, callsign, airline, aircraftType, category, origin, destination }) =>
            ({ id, callsign, airline, aircraftType, category, origin, destination })),
    };
};

/** Answers /api/flights*, or undefined for any other path. */
export const demoFlights = (method: string, path: string, q: Record<string, string>, body: Json): unknown => {
    const ok = <T,>(data: T) => ({ success: true, data });
    if (path === '/api/flights') return ok(snapshot(q.zone ?? 'browse'));
    if (path === '/api/flights/settings') {
        if (method === 'PUT') {
            const next = { ...settings };
            if (typeof body.enabled === 'boolean') next.enabled = body.enabled;
            for (const key of ['latitude', 'longitude', 'radiusKm'] as const) {
                const value = Number(body[key]);
                if (body[key] !== undefined && Number.isFinite(value)) next[key] = value;
            }
            settings = next;
        }
        return ok({ settings, browseRadiusKm: 25, limits: { minRadiusKm: 0.5, maxRadiusKm: 20 } });
    }
    if (path === '/api/flights/simulate') {
        if (method === 'DELETE') {
            simulation = null;
            return ok({});
        }
        const chosen = PRESETS.find((p) => p.id === body.preset) ?? PRESETS[0];
        const speed = chosen.groundSpeedKts * KTS_TO_KM_PER_SEC;
        const entryKm = settings.radiusKm + 0.6;
        const offsetKm = Math.min(0.35, settings.radiusKm * 0.15);
        const pathKm = Math.min(2 * Math.sqrt(entryKm ** 2 - offsetKm ** 2), speed * 150);
        const startedAt = Date.now();
        simulation = { preset: chosen, startedAt, endsAt: startedAt + (pathKm / speed) * 1000, pathKm, offsetKm };
        return ok(snapshot('browse'));
    }
    return undefined;
};
