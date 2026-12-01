import type {
    FlightAircraft,
    FlightAirport,
    FlightCardDisplay,
    FlightCardSize,
    FlightFeedStatus,
    FlightOverlaySettings,
    FlightSimulationPreset,
    FlightTrackerSettings,
    FlightsSnapshot,
    AircraftCategory,
} from '@openfamily/shared';
import { OPENFAMILY_VERSION } from '../version';
import logger from './logger';
import { airlineForCallsign, airlineForCode, categorize, isAirlineCallsign, tidyName, typeNameFor } from './flightData';
import {
    HOME_ASSISTANT_FLIGHTS_ENTITY,
    HOME_ASSISTANT_SOURCE,
    parseHomeAssistantFlights,
    type HomeAssistantLink,
} from './homeAssistantFlights';

/**
 * The live overhead flight tracker: which aircraft are in the sky around home.
 *
 * When the family has connected Home Assistant (Integrations page) and it runs
 * the Flightradar24 integration, positions come from its "current in area"
 * sensor first (lib/homeAssistantFlights): already described, no lookups. A
 * sensor that is missing, refuses the token or stops updating hands over to
 * the ADS-B feeds below until it answers again.
 *
 * Otherwise positions come from free, keyless ADS-B aggregators: adsb.fi first, then
 * adsb.one and adsb.lol (same readsb format) when it fails, answers 429 or a
 * 5xx. A provider that answers 429 is left alone for 15 to 30 seconds (longer
 * if it asks with Retry-After); any other failure rests it for 20 seconds.
 *
 * Polling is driven by viewers. Each GET /api/flights (the Kiosk and the
 * Flights page ask every 10 seconds while they are on screen) marks the home's
 * watch as viewed; a watch polls its provider every 10 seconds and stops by
 * itself 30 seconds after the last viewer left. One watch serves everyone
 * looking at the same home, so a Kiosk and two phones cost one request.
 *
 * Aircraft are described with hexdb.io (model, registration, owner, route,
 * airports), each hex, callsign and airport looked up once and kept in memory.
 * Nothing about the household leaves the server except the home coordinates
 * sent to the ADS-B provider, which is what a radius query is.
 */

// ── Settings ──────────────────────────────────────────────────────────────────

/**
 * The flyover overlay as it looks before anyone changes it: outlines at the
 * size Dave chose (scale 1), fully lit, from 500 ft up, with their tag; a slim
 * glass card that peeks for 5 s when an aircraft enters the alert zone.
 */
export const FLIGHT_OVERLAY_DEFAULTS: Readonly<FlightOverlaySettings> = Object.freeze({
    aircraftScale: 1,
    aircraftOpacity: 1,
    minAltitudeFt: 500,
    showCallsign: true,
    cardSize: 'compact',
    cardDisplay: 'peek',
    cardDurationSec: 10,
});

/** Noble Park, VIC, with a 3 km Kiosk alert zone and an 8 km flyover overlay. */
export const FLIGHT_TRACKER_DEFAULTS: Readonly<FlightTrackerSettings> = Object.freeze({
    enabled: true,
    latitude: -37.9667,
    longitude: 145.1833,
    radiusKm: 3,
    overlayRadiusKm: 8,
    overlay: FLIGHT_OVERLAY_DEFAULTS,
});

export const OVERLAY_LIMITS = Object.freeze({
    aircraftScale: { min: 0.5, max: 4 },
    aircraftOpacity: { min: 0.2, max: 1 },
    minAltitudeFt: { min: 0, max: 10_000 },
    cardDurationSec: { min: 3, max: 60 },
});
const CARD_SIZES: readonly FlightCardSize[] = ['compact', 'medium', 'large'];
const CARD_DISPLAYS: readonly FlightCardDisplay[] = ['peek', 'timed', 'overhead', 'dismiss', 'tap'];

/** The Flights page lists everything within this radius of home. */
export const BROWSE_RADIUS_KM = 25;
export const MIN_ALERT_RADIUS_KM = 0.5;
export const MAX_ALERT_RADIUS_KM = 20;
/** The overlay can only draw what the feed lists, so it stops at the browse radius. */
export const MIN_OVERLAY_RADIUS_KM = 1;
export const MAX_OVERLAY_RADIUS_KM = BROWSE_RADIUS_KM;
export const POLL_INTERVAL_MS = 10_000;

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const round = (value: number, digits: number): number => {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
};

const validLatitude = (value: unknown): value is number => isFiniteNumber(value) && value >= -90 && value <= 90;
const validLongitude = (value: unknown): value is number => isFiniteNumber(value) && value >= -180 && value <= 180;
const validRadius = (value: unknown): value is number =>
    isFiniteNumber(value) && value >= MIN_ALERT_RADIUS_KM && value <= MAX_ALERT_RADIUS_KM;
const validOverlayRadius = (value: unknown): value is number =>
    isFiniteNumber(value) && value >= MIN_OVERLAY_RADIUS_KM && value <= MAX_OVERLAY_RADIUS_KM;
const within = (limit: { min: number; max: number }) => (value: unknown): value is number =>
    isFiniteNumber(value) && value >= limit.min && value <= limit.max;
const validScale = within(OVERLAY_LIMITS.aircraftScale);
const validOpacity = within(OVERLAY_LIMITS.aircraftOpacity);
const validMinAltitude = within(OVERLAY_LIMITS.minAltitudeFt);
const validDuration = (value: unknown): value is number =>
    within(OVERLAY_LIMITS.cardDurationSec)(value) && Number.isInteger(value);
const isCardSize = (value: unknown): value is FlightCardSize => CARD_SIZES.includes(value as FlightCardSize);
const isCardDisplay = (value: unknown): value is FlightCardDisplay => CARD_DISPLAYS.includes(value as FlightCardDisplay);

/** The overlay part of the stored settings, field by field, defaults for anything missing or damaged. */
const parseOverlaySettings = (raw: unknown): FlightOverlaySettings => {
    const stored = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const d = FLIGHT_OVERLAY_DEFAULTS;
    return {
        aircraftScale: validScale(stored.aircraftScale) ? stored.aircraftScale : d.aircraftScale,
        aircraftOpacity: validOpacity(stored.aircraftOpacity) ? stored.aircraftOpacity : d.aircraftOpacity,
        minAltitudeFt: validMinAltitude(stored.minAltitudeFt) ? stored.minAltitudeFt : d.minAltitudeFt,
        showCallsign: typeof stored.showCallsign === 'boolean' ? stored.showCallsign : d.showCallsign,
        cardSize: isCardSize(stored.cardSize) ? stored.cardSize : d.cardSize,
        cardDisplay: isCardDisplay(stored.cardDisplay) ? stored.cardDisplay : d.cardDisplay,
        cardDurationSec: validDuration(stored.cardDurationSec) ? stored.cardDurationSec : d.cardDurationSec,
    };
};

/**
 * The settings stored on the family owner's row (users.flight_tracker, JSON
 * text). Missing or damaged fields fall back to the defaults one by one.
 */
export const parseFlightSettings = (raw: unknown): FlightTrackerSettings => {
    let stored: Record<string, unknown> = {};
    if (typeof raw === 'string' && raw.trim()) {
        try {
            const parsed = JSON.parse(raw) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) stored = parsed as Record<string, unknown>;
        } catch {
            // Damaged JSON: the defaults.
        }
    }
    return {
        enabled: typeof stored.enabled === 'boolean' ? stored.enabled : FLIGHT_TRACKER_DEFAULTS.enabled,
        latitude: validLatitude(stored.latitude) ? stored.latitude : FLIGHT_TRACKER_DEFAULTS.latitude,
        longitude: validLongitude(stored.longitude) ? stored.longitude : FLIGHT_TRACKER_DEFAULTS.longitude,
        radiusKm: validRadius(stored.radiusKm) ? stored.radiusKm : FLIGHT_TRACKER_DEFAULTS.radiusKm,
        overlayRadiusKm: validOverlayRadius(stored.overlayRadiusKm)
            ? stored.overlayRadiusKm
            : FLIGHT_TRACKER_DEFAULTS.overlayRadiusKm,
        overlay: parseOverlaySettings(stored.overlay),
    };
};

export type FlightSettingsUpdate =
    | { ok: true; settings: FlightTrackerSettings }
    | {
        ok: false;
        error: 'invalid_payload' | 'invalid_enabled' | 'invalid_latitude' | 'invalid_longitude' | 'invalid_radius'
            | 'invalid_overlay_radius' | 'invalid_overlay' | 'invalid_aircraft_scale' | 'invalid_aircraft_opacity'
            | 'invalid_min_altitude' | 'invalid_show_callsign' | 'invalid_card_size' | 'invalid_card_display'
            | 'invalid_card_duration';
    };

/** A number, or a string holding one (form fields): anything else is refused. */
const asNumber = (value: unknown): number | null => {
    if (isFiniteNumber(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
    return null;
};

/** Applies a partial update from PUT /api/flights/settings to the current settings. */
export const applyFlightSettingsUpdate = (current: FlightTrackerSettings, body: unknown): FlightSettingsUpdate => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'invalid_payload' };
    const input = body as Record<string, unknown>;
    const next: FlightTrackerSettings = { ...current };

    if ('enabled' in input) {
        if (typeof input.enabled !== 'boolean') return { ok: false, error: 'invalid_enabled' };
        next.enabled = input.enabled;
    }
    if ('latitude' in input) {
        const latitude = asNumber(input.latitude);
        if (!validLatitude(latitude)) return { ok: false, error: 'invalid_latitude' };
        next.latitude = round(latitude, 5);
    }
    if ('longitude' in input) {
        const longitude = asNumber(input.longitude);
        if (!validLongitude(longitude)) return { ok: false, error: 'invalid_longitude' };
        next.longitude = round(longitude, 5);
    }
    if ('radiusKm' in input) {
        const radiusKm = asNumber(input.radiusKm);
        if (!validRadius(radiusKm)) return { ok: false, error: 'invalid_radius' };
        next.radiusKm = round(radiusKm, 2);
    }
    if ('overlayRadiusKm' in input) {
        const overlayRadiusKm = asNumber(input.overlayRadiusKm);
        if (!validOverlayRadius(overlayRadiusKm)) return { ok: false, error: 'invalid_overlay_radius' };
        next.overlayRadiusKm = round(overlayRadiusKm, 2);
    }
    if ('overlay' in input) {
        const raw = input.overlay;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'invalid_overlay' };
        const overlay = raw as Record<string, unknown>;
        const nextOverlay: FlightOverlaySettings = { ...current.overlay };
        if ('aircraftScale' in overlay) {
            const value = asNumber(overlay.aircraftScale);
            if (!validScale(value)) return { ok: false, error: 'invalid_aircraft_scale' };
            nextOverlay.aircraftScale = round(value, 2);
        }
        if ('aircraftOpacity' in overlay) {
            const value = asNumber(overlay.aircraftOpacity);
            if (!validOpacity(value)) return { ok: false, error: 'invalid_aircraft_opacity' };
            nextOverlay.aircraftOpacity = round(value, 2);
        }
        if ('minAltitudeFt' in overlay) {
            const value = asNumber(overlay.minAltitudeFt);
            if (!validMinAltitude(value)) return { ok: false, error: 'invalid_min_altitude' };
            nextOverlay.minAltitudeFt = Math.round(value);
        }
        if ('showCallsign' in overlay) {
            if (typeof overlay.showCallsign !== 'boolean') return { ok: false, error: 'invalid_show_callsign' };
            nextOverlay.showCallsign = overlay.showCallsign;
        }
        if ('cardSize' in overlay) {
            if (!isCardSize(overlay.cardSize)) return { ok: false, error: 'invalid_card_size' };
            nextOverlay.cardSize = overlay.cardSize;
        }
        if ('cardDisplay' in overlay) {
            if (!isCardDisplay(overlay.cardDisplay)) return { ok: false, error: 'invalid_card_display' };
            nextOverlay.cardDisplay = overlay.cardDisplay;
        }
        if ('cardDurationSec' in overlay) {
            const value = asNumber(overlay.cardDurationSec);
            if (!validDuration(value)) return { ok: false, error: 'invalid_card_duration' };
            nextOverlay.cardDurationSec = value;
        }
        next.overlay = nextOverlay;
    }
    return { ok: true, settings: next };
};

// ── Geometry ──────────────────────────────────────────────────────────────────

const EARTH_RADIUS_KM = 6371.0088;
const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
const toDegrees = (radians: number): number => (radians * 180) / Math.PI;
const KTS_TO_KM_PER_SEC = 1.852 / 3600;

/** Great-circle distance and initial bearing from the first point to the second. */
export const distanceAndBearing = (
    fromLat: number, fromLon: number, toLat: number, toLon: number
): { distanceKm: number; bearingDeg: number } => {
    const phi1 = toRadians(fromLat);
    const phi2 = toRadians(toLat);
    const deltaPhi = toRadians(toLat - fromLat);
    const deltaLambda = toRadians(toLon - fromLon);
    const a = Math.sin(deltaPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;
    const distanceKm = 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
    const y = Math.sin(deltaLambda) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(deltaLambda);
    return { distanceKm, bearingDeg: (toDegrees(Math.atan2(y, x)) + 360) % 360 };
};

// ── ADS-B feed ────────────────────────────────────────────────────────────────

/** What a source that describes its aircraft (Flightradar24) already says: no lookup needed. */
export interface SourceDetails {
    flightNumber: string | null;
    airline: string | null;
    aircraftType: string | null;
    origin: FlightAirport | null;
    destination: FlightAirport | null;
}

/** One aircraft as the feed gives it, before any lookup. */
export interface RawAircraft {
    hex: string;
    callsign: string | null;
    registration: string | null;
    typeCode: string | null;
    description: string | null;
    operator: string | null;
    altitudeFt: number | null;
    onGround: boolean;
    groundSpeedKts: number | null;
    trackDeg: number | null;
    verticalRateFpm: number | null;
    lat: number;
    lon: number;
    emitterCategory: string | null;
    positionAgeSec: number;
    /** Set by Flightradar24 through Home Assistant; the ADS-B feeds leave it out. */
    details?: SourceDetails;
}

const text =(value: unknown, max = 80): string | null =>
    typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null;

/** A position older than this is no longer where the aircraft is. */
const MAX_POSITION_AGE_SEC = 60;
const MAX_AIRCRAFT = 250;

/** One entry of a readsb-style answer (adsb.fi v3, adsb.one v2, adsb.lol v2). */
export const normalizeReadsbAircraft = (entry: unknown): RawAircraft | null => {
    if (!entry || typeof entry !== 'object') return null;
    const a = entry as Record<string, unknown>;
    const hex = text(a.hex, 12)?.toLowerCase();
    if (!hex || !validLatitude(a.lat) || !validLongitude(a.lon)) return null;
    const positionAge = isFiniteNumber(a.seen_pos) ? a.seen_pos : isFiniteNumber(a.seen) ? a.seen : 0;
    if (positionAge > MAX_POSITION_AGE_SEC) return null;

    const category = text(a.category, 4)?.toUpperCase() ?? null;
    const typeCode = text(a.t, 6)?.toUpperCase() ?? null;
    // Airport vehicles and fixed obstacles (emitter categories C1 to C7, the
    // "GND" and "TWR" pseudo-types) also transmit: they are not aircraft.
    if ((category && category.startsWith('C')) || typeCode === 'GND' || typeCode === 'TWR') return null;

    const onGround = a.alt_baro === 'ground';
    const altitude = onGround ? 0 : isFiniteNumber(a.alt_baro) ? a.alt_baro : isFiniteNumber(a.alt_geom) ? a.alt_geom : null;
    const track = isFiniteNumber(a.track) ? a.track : isFiniteNumber(a.true_heading) ? a.true_heading : null;
    const verticalRate = isFiniteNumber(a.baro_rate) ? a.baro_rate : isFiniteNumber(a.geom_rate) ? a.geom_rate : null;

    return {
        hex,
        callsign: text(a.flight, 10)?.toUpperCase().replace(/\s+/g, '') || null,
        registration: text(a.r, 12),
        typeCode,
        description: text(a.desc),
        operator: text(a.ownOp),
        altitudeFt: altitude === null ? null : Math.round(altitude),
        onGround,
        groundSpeedKts: isFiniteNumber(a.gs) ? round(a.gs, 1) : null,
        trackDeg: track === null ? null : round(((track % 360) + 360) % 360, 1),
        verticalRateFpm: verticalRate === null ? null : Math.round(verticalRate),
        lat: a.lat as number,
        lon: a.lon as number,
        emitterCategory: category,
        positionAgeSec: round(Math.max(0, positionAge), 1),
    };
};

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
const defaultFetcher: Fetcher = (url, init) => fetch(url, init);
let fetcher: Fetcher = defaultFetcher;

/** Lets the tests answer in place of the real services. */
export const setFlightFetcherForTests = (replacement: Fetcher | null): void => {
    fetcher = replacement ?? defaultFetcher;
};

const USER_AGENT = `OpenFamily/${OPENFAMILY_VERSION} (household flight tracker)`;
const FEED_TIMEOUT_MS = 6_000;
const HEXDB_TIMEOUT_MS = 5_000;
const MAX_BODY_BYTES = 3_000_000;

interface JsonAnswer { status: number; retryAfter: string | null; body: unknown }

const readCapped = async (response: Response, maxBytes: number): Promise<string> => {
    if (!response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let received = 0;
    let body = '';
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return body + decoder.decode();
            received += value.byteLength;
            if (received > maxBytes) throw new Error('response_too_large');
            body += decoder.decode(value, { stream: true });
        }
    } finally {
        await reader.cancel().catch(() => undefined);
    }
};

const getJson = async (url: string, timeoutMs: number, extraHeaders: Record<string, string> = {}): Promise<JsonAnswer> => {
    const response = await fetcher(url, {
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT, ...extraHeaders },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
    });
    const retryAfter = response.headers.get('retry-after');
    if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return { status: response.status, retryAfter, body: null };
    }
    const raw = await readCapped(response, MAX_BODY_BYTES);
    try {
        return { status: response.status, retryAfter, body: JSON.parse(raw) as unknown };
    } catch {
        return { status: 502, retryAfter, body: null };
    }
};

/** Requests to one host go one at a time, at least `gapMs` apart. */
interface Lane { chain: Promise<unknown>; last: number }
const newLane = (): Lane => ({ chain: Promise.resolve(), last: 0 });
const delay = (ms: number): Promise<void> => new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
});

const inLane = <T>(lane: Lane, gapMs: number, task: () => Promise<T>): Promise<T> => {
    const run = lane.chain.then(async () => {
        const wait = lane.last + gapMs - Date.now();
        if (wait > 0) await delay(wait);
        lane.last = Date.now();
        return task();
    });
    lane.chain = run.catch(() => undefined);
    return run;
};

interface Provider {
    name: string;
    url: (lat: string, lon: string, nm: number) => string;
    lane: Lane;
    /** Not asked again before this time (ms since epoch). */
    restUntil: number;
    failing: boolean;
}

const provider = (name: string, url: Provider['url']): Provider =>
    ({ name, url, lane: newLane(), restUntil: 0, failing: false });

const PROVIDERS: Provider[] = [
    provider('adsb.fi', (lat, lon, nm) => `https://opendata.adsb.fi/api/v3/lat/${lat}/lon/${lon}/dist/${nm}`),
    provider('adsb.one', (lat, lon, nm) => `https://api.adsb.one/v2/point/${lat}/${lon}/${nm}`),
    provider('adsb.lol', (lat, lon, nm) => `https://api.adsb.lol/v2/point/${lat}/${lon}/${nm}`),
];

/** adsb.fi asks for at most one request a second; the others get the same courtesy. */
const PROVIDER_GAP_MS = 1_100;
const FAILURE_REST_MS = 20_000;
const MAX_RATE_LIMIT_REST_MS = 120_000;

/** How long to leave a provider alone after a 429: 15 to 30 s, or what it asks, up to 2 minutes. */
export const rateLimitRestMs = (retryAfter: string | null, random: () => number = Math.random): number => {
    const base = 15_000 + Math.round(random() * 15_000);
    const asked = retryAfter && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter.trim()) * 1000 : 0;
    return Math.min(Math.max(base, asked), MAX_RATE_LIMIT_REST_MS);
};

const providerFailed = (provider: Provider, reason: string, restMs: number): void => {
    provider.restUntil = Date.now() + restMs;
    if (!provider.failing) {
        provider.failing = true;
        logger.warn('flights.provider_failed', { provider: provider.name, reason, restSeconds: Math.round(restMs / 1000) });
    }
};

const providerAnswered = (provider: Provider): void => {
    if (provider.failing) {
        provider.failing = false;
        logger.info('flights.provider_recovered', { provider: provider.name });
    }
};

/**
 * Every aircraft within `radiusKm` of a point, from the first provider that
 * answers. Null when none could (all failing or resting).
 */
export const fetchNearbyAircraft = async (
    lat: number, lon: number, radiusKm: number
): Promise<{ source: string; aircraft: RawAircraft[] } | null> => {
    // The query radius is in nautical miles; round up and filter by distance afterwards.
    const nm = Math.max(1, Math.ceil(radiusKm / 1.852));
    for (const provider of PROVIDERS) {
        if (Date.now() < provider.restUntil) continue;
        try {
            const answer = await inLane(provider.lane, PROVIDER_GAP_MS, () =>
                getJson(provider.url(lat.toFixed(4), lon.toFixed(4), nm), FEED_TIMEOUT_MS));
            if (answer.status === 429) {
                providerFailed(provider, 'rate_limited', rateLimitRestMs(answer.retryAfter));
                continue;
            }
            const body = answer.body as Record<string, unknown> | null;
            const list = body && (Array.isArray(body.ac) ? body.ac : Array.isArray(body.aircraft) ? body.aircraft : null);
            if (answer.status !== 200 || !list) {
                providerFailed(provider, answer.status === 200 ? 'bad_payload' : `http_${answer.status}`, FAILURE_REST_MS);
                continue;
            }
            providerAnswered(provider);
            const aircraft = list
                .map(normalizeReadsbAircraft)
                .filter((item): item is RawAircraft => item !== null)
                .slice(0, MAX_AIRCRAFT);
            return { source: provider.name, aircraft };
        } catch (error) {
            providerFailed(provider, error instanceof Error ? error.message : String(error), FAILURE_REST_MS);
        }
    }
    return null;
};

// ── Flightradar24 through Home Assistant ──────────────────────────────────────

interface HomeAssistantHealth { restUntil: number; failing: boolean }

/** Per Home Assistant (base URL): when to ask again after a failure. */
const homeAssistantHealth = new Map<string, HomeAssistantHealth>();
const HOME_ASSISTANT_TIMEOUT_MS = 6_000;
const HOME_ASSISTANT_FAILURE_REST_MS = 30_000;
/** A missing sensor or a refused token is a setup matter: ask again in five minutes. */
const HOME_ASSISTANT_SETUP_REST_MS = 300_000;

/**
 * The aircraft of the family's Flightradar24 sensor, or null when Home
 * Assistant cannot give them now (resting after a failure, unreachable, no
 * such sensor, token refused, sensor stopped updating): the ADS-B feeds then
 * answer instead. The token is sent to Home Assistant only, never logged.
 */
export const fetchHomeAssistantAircraft = async (link: HomeAssistantLink): Promise<RawAircraft[] | null> => {
    const health = homeAssistantHealth.get(link.baseUrl) ?? { restUntil: 0, failing: false };
    homeAssistantHealth.set(link.baseUrl, health);
    if (Date.now() < health.restUntil) return null;

    const failed = (reason: string, restMs: number): null => {
        health.restUntil = Date.now() + restMs;
        if (!health.failing) {
            health.failing = true;
            logger.warn('flights.home_assistant_failed', { reason, restSeconds: Math.round(restMs / 1000) });
        }
        return null;
    };

    try {
        const answer = await getJson(
            `${link.baseUrl}/api/states/${HOME_ASSISTANT_FLIGHTS_ENTITY}`,
            HOME_ASSISTANT_TIMEOUT_MS,
            { Authorization: `Bearer ${link.token}` }
        );
        if (answer.status === 401 || answer.status === 403) return failed('unauthorized', HOME_ASSISTANT_SETUP_REST_MS);
        if (answer.status === 404) return failed('sensor_missing', HOME_ASSISTANT_SETUP_REST_MS);
        if (answer.status !== 200) return failed(`http_${answer.status}`, HOME_ASSISTANT_FAILURE_REST_MS);
        const read = parseHomeAssistantFlights(answer.body);
        if (!read.ok) return failed(read.reason, HOME_ASSISTANT_FAILURE_REST_MS);
        if (health.failing) {
            health.failing = false;
            logger.info('flights.home_assistant_recovered');
        }
        return read.aircraft;
    } catch (error) {
        return failed(error instanceof Error ? error.message : String(error), HOME_ASSISTANT_FAILURE_REST_MS);
    }
};

// ── Lookups (hexdb.io) ────────────────────────────────────────────────────────

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A small in-memory cache with a lifetime per entry; the oldest entry goes first when full. */
class TtlCache<V> {
    private readonly entries = new Map<string, { value: V; expiresAt: number }>();

    constructor(private readonly maxEntries: number) {}

    has(key: string): boolean {
        return this.get(key) !== undefined;
    }

    /** undefined: not known (or expired). */
    get(key: string): V | undefined {
        const entry = this.entries.get(key);
        if (!entry) return undefined;
        if (entry.expiresAt <= Date.now()) {
            this.entries.delete(key);
            return undefined;
        }
        return entry.value;
    }

    set(key: string, value: V, ttlMs: number): void {
        this.entries.delete(key);
        if (this.entries.size >= this.maxEntries) {
            const oldest = this.entries.keys().next().value;
            if (oldest !== undefined) this.entries.delete(oldest);
        }
        this.entries.set(key, { value, expiresAt: Date.now() + ttlMs });
    }

    clear(): void {
        this.entries.clear();
    }
}

interface AircraftInfo {
    registration: string | null;
    typeCode: string | null;
    typeName: string | null;
    owner: string | null;
    operatorCode: string | null;
}

interface RouteInfo { origin: FlightAirport | null; destination: FlightAirport | null }

// null = hexdb.io does not know it (or could not be asked, for a short while).
const aircraftInfo = new TtlCache<AircraftInfo | null>(5000);
const routeInfo = new TtlCache<RouteInfo | null>(5000);
const airportInfo = new TtlCache<FlightAirport | null>(2000);
const lookupsInFlight = new Map<string, Promise<void>>();
const hexdbLane = newLane();
const HEXDB_BASE = 'https://hexdb.io/api/v2';
const HEXDB_GAP_MS = 250;
const LOOKUP_ERROR_TTL_MS = 10 * MINUTE;

const hexdb = async (path: string): Promise<Record<string, unknown> | null> => {
    const answer = await inLane(hexdbLane, HEXDB_GAP_MS, () => getJson(`${HEXDB_BASE}${path}`, HEXDB_TIMEOUT_MS));
    if (answer.status === 404) return null;
    if (answer.status !== 200 || !answer.body || typeof answer.body !== 'object' || Array.isArray(answer.body)) {
        throw new Error(`hexdb_${answer.status}`);
    }
    return answer.body as Record<string, unknown>;
};

/** Runs a lookup once, however many callers want it at the same time. */
const once = (key: string, task: () => Promise<void>): Promise<void> => {
    const running = lookupsInFlight.get(key);
    if (running) return running;
    const started = task()
        .catch(() => undefined)
        .finally(() => lookupsInFlight.delete(key));
    lookupsInFlight.set(key, started);
    return started;
};

const isIcaoHex = (hex: string): boolean => /^[0-9a-f]{6}$/.test(hex);

const lookupAircraft = (hex: string): Promise<void> => {
    if (!isIcaoHex(hex) || aircraftInfo.has(hex)) return Promise.resolve();
    return once(`aircraft:${hex}`, async () => {
        try {
            const body = await hexdb(`/aircraft/${hex}`);
            if (!body) {
                aircraftInfo.set(hex, null, DAY);
                return;
            }
            const manufacturer = tidyName(text(body.manufacturer));
            const model = text(body.type);
            const typeName = model
                ? (manufacturer && !model.toLowerCase().startsWith(manufacturer.toLowerCase()) ? `${manufacturer} ${model}` : model)
                : null;
            aircraftInfo.set(hex, {
                registration: text(body.registration, 12),
                typeCode: text(body.icao_type_code, 6)?.toUpperCase() ?? null,
                typeName,
                owner: tidyName(text(body.registered_owner)),
                operatorCode: text(body.operator_flag_code, 4)?.toUpperCase() ?? null,
            }, 7 * DAY);
        } catch {
            aircraftInfo.set(hex, null, LOOKUP_ERROR_TTL_MS);
        }
    });
};

/** An airport from hexdb.io: an object with codes and a name, or a bare code. */
const airportFromHexdb = (value: unknown): FlightAirport | null => {
    if (typeof value === 'string') {
        const code = value.trim().toUpperCase();
        if (!/^[A-Z0-9]{3,4}$/.test(code)) return null;
        return { code, iata: code.length === 3 ? code : null, icao: code.length === 4 ? code : null, name: null };
    }
    if (!value || typeof value !== 'object') return null;
    const airport = value as Record<string, unknown>;
    const iata = text(airport.iata, 3)?.toUpperCase() ?? null;
    const icao = text(airport.icao, 4)?.toUpperCase() ?? null;
    const code = iata ?? icao;
    if (!code) return null;
    return { code, iata, icao, name: text(airport.name) ?? text(airport.airport) };
};

const lookupAirport = (code: string): Promise<void> => {
    if (airportInfo.has(code)) return Promise.resolve();
    return once(`airport:${code}`, async () => {
        try {
            const body = await hexdb(`/airports/${encodeURIComponent(code)}`);
            const airport = body ? airportFromHexdb(body) : null;
            airportInfo.set(code, airport, airport ? 30 * DAY : 7 * DAY);
        } catch {
            airportInfo.set(code, null, LOOKUP_ERROR_TTL_MS);
        }
    });
};

/** Fills in the name of an airport given only by its code. */
const completeAirport = async (value: unknown): Promise<FlightAirport | null> => {
    const airport = airportFromHexdb(value);
    if (!airport || airport.name) return airport;
    const code = airport.icao ?? airport.code;
    await lookupAirport(code);
    return airportInfo.get(code) ?? airport;
};

const lookupRoute = (callsign: string): Promise<void> => {
    if (routeInfo.has(callsign)) return Promise.resolve();
    return once(`route:${callsign}`, async () => {
        try {
            const body = await hexdb(`/routes/${encodeURIComponent(callsign)}`);
            if (!body) {
                routeInfo.set(callsign, null, 6 * HOUR);
                return;
            }
            const origin = await completeAirport(body.origin);
            const destination = await completeAirport(body.destination);
            routeInfo.set(callsign, origin || destination ? { origin, destination } : null, 12 * HOUR);
        } catch {
            routeInfo.set(callsign, null, LOOKUP_ERROR_TTL_MS);
        }
    });
};

/** Starts what is still unknown about an aircraft; resolves when it is known (or failed). */
const lookupsFor = (raw: RawAircraft): Promise<void>[] => {
    // Flightradar24 already described it.
    if (raw.details) return [];
    const waits: Promise<void>[] = [];
    if (isIcaoHex(raw.hex) && !aircraftInfo.has(raw.hex)) waits.push(lookupAircraft(raw.hex));
    if (isAirlineCallsign(raw.callsign) && !routeInfo.has(raw.callsign)) waits.push(lookupRoute(raw.callsign));
    return waits;
};

/** Each poll looks up at most this many new aircraft, the closest first. */
const LOOKUPS_PER_POLL = 8;

const startLookups = (aircraft: RawAircraft[], lat: number, lon: number): void => {
    const unknown = aircraft
        .filter((raw) => !raw.details && ((isIcaoHex(raw.hex) && !aircraftInfo.has(raw.hex))
            || (isAirlineCallsign(raw.callsign) && !routeInfo.has(raw.callsign))))
        .map((raw) => ({ raw, distance: distanceAndBearing(lat, lon, raw.lat, raw.lon).distanceKm }))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, LOOKUPS_PER_POLL);
    for (const { raw } of unknown) lookupsFor(raw);
};

// ── Describing an aircraft ────────────────────────────────────────────────────

export const describeAircraft = (
    raw: RawAircraft, settings: FlightTrackerSettings, extraAgeSec: number
): FlightAircraft => {
    const { distanceKm, bearingDeg } = distanceAndBearing(settings.latitude, settings.longitude, raw.lat, raw.lon);
    const details = raw.details ?? null;
    const info = details ? null : aircraftInfo.get(raw.hex) ?? null;
    const route = details ? details : raw.callsign ? routeInfo.get(raw.callsign) ?? null : null;
    const typeCode = raw.typeCode ?? info?.typeCode ?? null;
    // An airline only for an airline callsign: a private aircraft's owner is
    // nobody's business on a wall display. Flightradar24 names the airline
    // only for airline flights.
    const airline = details
        ? details.airline
        : airlineForCallsign(raw.callsign)
            ?? (isAirlineCallsign(raw.callsign)
                ? airlineForCode(info?.operatorCode) ?? info?.owner ?? tidyName(raw.operator)
                : null);
    return {
        hex: raw.hex,
        callsign: raw.callsign,
        flightNumber: details?.flightNumber ?? null,
        airline,
        aircraftType: details?.aircraftType ?? typeNameFor(typeCode) ?? info?.typeName ?? tidyName(raw.description) ?? typeCode,
        typeCode,
        registration: raw.registration ?? info?.registration ?? null,
        altitudeFt: raw.altitudeFt,
        onGround: raw.onGround,
        groundSpeedKts: raw.groundSpeedKts,
        trackDeg: raw.trackDeg,
        verticalRateFpm: raw.verticalRateFpm,
        distanceKm: round(distanceKm, 2),
        bearingDeg: round(bearingDeg, 1),
        positionAgeSec: round(raw.positionAgeSec + Math.max(0, extraAgeSec), 1),
        origin: route?.origin ?? null,
        destination: route?.destination ?? null,
        category: categorize(raw.emitterCategory, typeCode),
        inAlertZone: !raw.onGround && distanceKm <= settings.radiusKm,
        simulated: false,
    };
};

// ── Watches: polling while someone looks ──────────────────────────────────────

interface FeedSnapshot { fetchedAt: number; source: string; aircraft: RawAircraft[] }

interface Watch {
    key: string;
    lat: number;
    lon: number;
    radiusKm: number;
    /** Asked first when set: the family's Flightradar24 sensor. */
    homeAssistant: HomeAssistantLink | null;
    lastViewedAt: number;
    snapshot: FeedSnapshot | null;
    running: boolean;
    timer: NodeJS.Timeout | null;
    inflight: Promise<void> | null;
}

const watches = new Map<string, Watch>();
/** Polling stops this long after the last viewer asked. */
const IDLE_AFTER_MS = 30_000;
/** A watch nobody has looked at for this long is dropped, with its data. */
const FORGET_AFTER_MS = 15 * MINUTE;
/** Data older than this is reported as stale. */
const STALE_AFTER_MS = 25_000;
/** How long a first request waits for the first answer before replying without it. */
const FIRST_ANSWER_WAIT_MS = 8_000;
/** How long a request waits for lookups of aircraft in the alert zone (for the Kiosk banner). */
const LOOKUP_WAIT_MS = 2_500;

const refresh = (watch: Watch): Promise<void> => {
    if (!watch.inflight) {
        watch.inflight = (async () => {
            try {
                const fromHomeAssistant = watch.homeAssistant ? await fetchHomeAssistantAircraft(watch.homeAssistant) : null;
                const result = fromHomeAssistant
                    ? { source: HOME_ASSISTANT_SOURCE, aircraft: fromHomeAssistant }
                    : await fetchNearbyAircraft(watch.lat, watch.lon, watch.radiusKm);
                if (result) {
                    watch.snapshot = { fetchedAt: Date.now(), source: result.source, aircraft: result.aircraft };
                    startLookups(result.aircraft, watch.lat, watch.lon);
                }
            } catch (error) {
                logger.warn('flights.poll_failed', { error: error instanceof Error ? error.message : String(error) });
            } finally {
                watch.inflight = null;
            }
        })();
    }
    return watch.inflight;
};

const cycle = async (watch: Watch): Promise<void> => {
    await refresh(watch);
    if (Date.now() - watch.lastViewedAt > IDLE_AFTER_MS) {
        watch.running = false;
        watch.timer = null;
        logger.info('flights.polling_paused', { watch: watch.key });
        return;
    }
    watch.timer = setTimeout(() => { void cycle(watch); }, POLL_INTERVAL_MS);
    watch.timer.unref?.();
};

const watchFor = (settings: FlightTrackerSettings, homeAssistant: HomeAssistantLink | null): Watch => {
    const radiusKm = Math.max(BROWSE_RADIUS_KM, settings.radiusKm);
    // A family with Home Assistant has its own watch: its sensor is its own.
    const key = `${homeAssistant ? `ha:${homeAssistant.baseUrl}|` : ''}`
        + `${settings.latitude.toFixed(4)},${settings.longitude.toFixed(4)},${Math.ceil(radiusKm)}`;
    let watch = watches.get(key);
    if (!watch) {
        const now = Date.now();
        for (const [otherKey, other] of watches) {
            if (!other.running && now - other.lastViewedAt > FORGET_AFTER_MS) watches.delete(otherKey);
        }
        watch = {
            key, lat: settings.latitude, lon: settings.longitude, radiusKm, homeAssistant,
            lastViewedAt: now, snapshot: null, running: false, timer: null, inflight: null,
        };
        watches.set(key, watch);
    }
    // A new token for the same Home Assistant takes effect at once.
    watch.homeAssistant = homeAssistant;
    watch.lastViewedAt = Date.now();
    if (!watch.running) {
        watch.running = true;
        logger.info('flights.polling_started', { watch: key });
        void cycle(watch);
    }
    return watch;
};

// ── Simulate Overhead Flight ──────────────────────────────────────────────────

export interface SimulationPreset extends FlightSimulationPreset {
    flightNumber: string | null;
    typeCode: string;
    registration: string;
    altitudeFt: number;
    groundSpeedKts: number;
    trackDeg: number;
    verticalRateFpm: number;
    originAirport: FlightAirport;
    destinationAirport: FlightAirport | null;
}

const airport = (iata: string, icao: string, name: string): FlightAirport => ({ code: iata, iata, icao, name });
const MEL = airport('MEL', 'YMML', 'Melbourne Airport');
const SYD = airport('SYD', 'YSSY', 'Sydney Kingsford Smith Airport');
const DXB = airport('DXB', 'OMDB', 'Dubai International Airport');
const MBW = airport('MBW', 'YMMB', 'Moorabbin Airport');
const MEB = airport('MEB', 'YMEN', 'Essendon Fields Airport');

const preset = (
    id: string, callsign: string, airline: string, aircraftType: string, category: AircraftCategory,
    details: Omit<SimulationPreset, keyof FlightSimulationPreset>
): SimulationPreset => ({
    id, callsign, airline, aircraftType, category,
    origin: details.originAirport.code,
    destination: details.destinationAirport?.code ?? '',
    ...details,
});

const SIMULATION_PRESETS: SimulationPreset[] = [
    preset('qantas-738', 'QFA401', 'Qantas', 'Boeing 737-800', 'narrowbody', {
        flightNumber: 'QF401', typeCode: 'B738', registration: 'VH-VXA', altitudeFt: 4200, groundSpeedKts: 210, trackDeg: 52,
        verticalRateFpm: 1800, originAirport: MEL, destinationAirport: SYD,
    }),
    preset('emirates-a388', 'UAE408', 'Emirates', 'Airbus A380-800', 'heavy', {
        flightNumber: 'EK408', typeCode: 'A388', registration: 'A6-EUA', altitudeFt: 4200, groundSpeedKts: 180, trackDeg: 318,
        verticalRateFpm: -900, originAirport: DXB, destinationAirport: MEL,
    }),
    preset('cessna-172', 'VHSIM', '', 'Cessna 172 Skyhawk', 'light', {
        flightNumber: null, typeCode: 'C172', registration: 'VH-SIM', altitudeFt: 1500, groundSpeedKts: 105, trackDeg: 245,
        verticalRateFpm: 0, originAirport: MBW, destinationAirport: MBW,
    }),
    preset('helicopter', 'VHSIH', '', 'Airbus H135', 'helicopter', {
        flightNumber: null, typeCode: 'EC35', registration: 'VH-SIH', altitudeFt: 1200, groundSpeedKts: 110, trackDeg: 160,
        verticalRateFpm: 0, originAirport: MEB, destinationAirport: null,
    }),
];

export const simulationPresets = (): FlightSimulationPreset[] =>
    SIMULATION_PRESETS.map(({ id, callsign, airline, aircraftType, category, origin, destination }) =>
        ({ id, callsign, airline, aircraftType, category, origin, destination }));

export interface Simulation {
    preset: SimulationPreset;
    startedAt: number;
    endsAt: number;
    pathKm: number;
    offsetKm: number;
}

const simulations = new Map<string, Simulation>();
/** A test flyover never lasts longer than this, whatever the radius and speed. */
const MAX_SIMULATION_SEC = 150;

/**
 * Starts a test flyover for a family: the aircraft enters just outside the
 * alert zone, passes a few hundred metres from home at its real ground speed
 * and heading, and leaves on the far side. Null for an unknown preset.
 */
export const startSimulation = (
    familyId: string, presetId: unknown, settings: FlightTrackerSettings
): Simulation | null => {
    const chosen = presetId === undefined || presetId === null || presetId === ''
        ? SIMULATION_PRESETS[0]
        : SIMULATION_PRESETS.find((candidate) => candidate.id === presetId);
    if (!chosen) return null;
    const speedKmPerSec = chosen.groundSpeedKts * KTS_TO_KM_PER_SEC;
    const entryKm = settings.radiusKm + 0.6;
    const offsetKm = Math.min(0.35, settings.radiusKm * 0.15);
    const pathKm = Math.min(2 * Math.sqrt(entryKm ** 2 - offsetKm ** 2), speedKmPerSec * MAX_SIMULATION_SEC);
    const startedAt = Date.now();
    const simulation: Simulation = {
        preset: chosen,
        startedAt,
        endsAt: startedAt + Math.round((pathKm / speedKmPerSec) * 1000),
        pathKm,
        offsetKm,
    };
    simulations.set(familyId, simulation);
    return simulation;
};

export const stopSimulation = (familyId: string): boolean => simulations.delete(familyId);

const activeSimulation = (familyId: string, now: number): Simulation | null => {
    const simulation = simulations.get(familyId);
    if (!simulation) return null;
    if (now >= simulation.endsAt) {
        simulations.delete(familyId);
        return null;
    }
    return simulation;
};

/** Where the test aircraft is at `now`, relative to home. */
export const simulatedAircraft = (simulation: Simulation, now: number, alertRadiusKm: number): FlightAircraft => {
    const { preset: chosen } = simulation;
    const elapsedSec = Math.max(0, (now - simulation.startedAt) / 1000);
    const along = -simulation.pathKm / 2 + chosen.groundSpeedKts * KTS_TO_KM_PER_SEC * elapsedSec;
    const heading = toRadians(chosen.trackDeg);
    // Along the track, plus a sideways offset to its right (east, north in km).
    const east = Math.sin(heading) * along + Math.cos(heading) * simulation.offsetKm;
    const north = Math.cos(heading) * along - Math.sin(heading) * simulation.offsetKm;
    const distanceKm = Math.hypot(east, north);
    return {
        hex: `sim-${chosen.id}`,
        callsign: chosen.callsign,
        flightNumber: chosen.flightNumber,
        airline: chosen.airline || null,
        aircraftType: chosen.aircraftType,
        typeCode: chosen.typeCode,
        registration: chosen.registration,
        altitudeFt: chosen.altitudeFt,
        onGround: false,
        groundSpeedKts: chosen.groundSpeedKts,
        trackDeg: chosen.trackDeg,
        verticalRateFpm: chosen.verticalRateFpm,
        distanceKm: round(distanceKm, 2),
        bearingDeg: round((toDegrees(Math.atan2(east, north)) + 360) % 360, 1),
        positionAgeSec: 0,
        origin: chosen.originAirport,
        destination: chosen.destinationAirport,
        category: chosen.category,
        inAlertZone: distanceKm <= alertRadiusKm,
        simulated: true,
    };
};

// ── The answer to GET /api/flights ────────────────────────────────────────────

const raceWith = async (work: Promise<unknown>, ms: number): Promise<void> => {
    await Promise.race([work.then(() => undefined), delay(ms)]);
};

export const flightsSnapshot = async (
    familyId: string,
    settings: FlightTrackerSettings,
    zone: 'alert' | 'browse',
    homeAssistant: HomeAssistantLink | null = null
): Promise<FlightsSnapshot> => {
    let feed: FeedSnapshot | null = null;
    let status: FlightFeedStatus = 'disabled';

    if (settings.enabled) {
        const watch = watchFor(settings, homeAssistant);
        const fresh = watch.snapshot && Date.now() - watch.snapshot.fetchedAt <= STALE_AFTER_MS;
        if (!fresh && watch.inflight) await raceWith(watch.inflight, FIRST_ANSWER_WAIT_MS);
        feed = watch.snapshot;
        status = !feed ? 'unavailable' : Date.now() - feed.fetchedAt > STALE_AFTER_MS ? 'stale' : 'ok';

        // The Kiosk banner names the airline, model and route of what is
        // overhead: give those lookups a moment before answering.
        if (feed) {
            const overhead = feed.aircraft.filter((raw) => !raw.onGround
                && distanceAndBearing(settings.latitude, settings.longitude, raw.lat, raw.lon).distanceKm <= settings.radiusKm);
            const waits = overhead.flatMap(lookupsFor);
            if (waits.length > 0) await raceWith(Promise.all(waits), LOOKUP_WAIT_MS);
        }
    }

    const answeredAt = Date.now();
    let aircraft = feed
        ? feed.aircraft
            .map((raw) => describeAircraft(raw, settings, (answeredAt - feed!.fetchedAt) / 1000))
            .filter((item) => item.distanceKm <= BROWSE_RADIUS_KM)
        : [];

    const simulation = activeSimulation(familyId, answeredAt);
    if (simulation) aircraft.push(simulatedAircraft(simulation, answeredAt, settings.radiusKm));
    aircraft.sort((a, b) => a.distanceKm - b.distanceKm);
    if (zone === 'alert') aircraft = aircraft.filter((item) => item.inAlertZone);

    return {
        settings,
        browseRadiusKm: BROWSE_RADIUS_KM,
        aircraft,
        fetchedAt: feed ? new Date(feed.fetchedAt).toISOString() : simulation ? new Date(answeredAt).toISOString() : null,
        source: feed?.source ?? (simulation ? 'simulation' : null),
        status,
        pollSeconds: POLL_INTERVAL_MS / 1000,
        simulation: {
            active: Boolean(simulation),
            endsAt: simulation ? new Date(simulation.endsAt).toISOString() : null,
            presetId: simulation?.preset.id ?? null,
        },
        simulationPresets: simulationPresets(),
    };
};

/** Forgets every watch, lookup, rest and simulation (tests). */
export const resetFlightTrackerForTests = (): void => {
    for (const watch of watches.values()) {
        if (watch.timer) clearTimeout(watch.timer);
    }
    watches.clear();
    homeAssistantHealth.clear();
    simulations.clear();
    aircraftInfo.clear();
    routeInfo.clear();
    airportInfo.clear();
    lookupsInFlight.clear();
    for (const provider of PROVIDERS) {
        provider.restUntil = 0;
        provider.failing = false;
        provider.lane.chain = Promise.resolve();
        provider.lane.last = 0;
    }
    hexdbLane.chain = Promise.resolve();
    hexdbLane.last = 0;
};
