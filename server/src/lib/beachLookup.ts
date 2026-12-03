import type { BeachLookupMatch, BeachLookupResult } from '@openfamily/shared';
import { OPENFAMILY_VERSION } from '../version';
import { knownBeach, sameBeach } from './knownBeaches';
import logger from './logger';
import { askOpenMeteo } from './weather';

// Circe: where is this beach? OpenStreetMap's Nominatim is asked first, then
// Open-Meteo's geocoder (towns, for a beach nobody mapped), and the family can
// always type the coordinates themselves.
//
// Nominatim is a volunteer service with rules, kept here for every caller: a
// User-Agent that names the app, at most one request a second, answers cached,
// and no search as you type. Only a tap on "Find beach" or a question to Cast a
// Spell ever gets here.

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
export const LOOKUP_USER_AGENT = `Circe/${OPENFAMILY_VERSION} (self-hosted household app; beach lookup on request)`;
const TIMEOUT_MS = 10_000;
/** A little over the second Nominatim asks for. */
export const NOMINATIM_INTERVAL_MS = 1100;
const FOUND_CACHE_MS = 24 * 60 * 60_000;
const EMPTY_CACHE_MS = 10 * 60_000;
const MAX_CACHED = 300;
const MAX_MATCHES = 5;
const DEFAULT_STATE = 'Victoria';

export class BeachLookupError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'BeachLookupError';
    }
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
const defaultFetcher: Fetcher = (url, init) => fetch(url, init);
let fetcher: Fetcher = defaultFetcher;

// ─── One request a second ──────────────────────────────────────────────────

let lastAsked = 0;
let queue: Promise<unknown> = Promise.resolve();

/** Runs after everything already waiting, a second after the last request left. */
const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const turn = queue.then(async () => {
        const wait = lastAsked + NOMINATIM_INTERVAL_MS - Date.now();
        if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
        lastAsked = Date.now();
        return run();
    });
    queue = turn.catch(() => undefined);
    return turn;
};

// ─── OpenStreetMap ─────────────────────────────────────────────────────────

const AUSTRALIAN_STATE = /\b(?:victoria|vic|new south wales|nsw|queensland|qld|south australia|sa|western australia|wa|tasmania|tas|northern territory|nt|act|australian capital territory)\b/i;

/** "Half Moon Bay, Black Rock" is in Victoria unless the region says otherwise. */
export const searchWords = (name: string, region: string | null): string =>
    [name, region, region && AUSTRALIAN_STATE.test(region) ? null : DEFAULT_STATE, 'Australia'].filter(Boolean).join(', ');

export const nominatimUrl = (words: string): string =>
    `${NOMINATIM_URL}?format=json&addressdetails=1&limit=10&countrycodes=au&accept-language=en&q=${encodeURIComponent(words)}`;

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

const degrees = (value: unknown, limit: number): number | null => {
    const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
    return Number.isFinite(number) && Math.abs(number) <= limit ? Math.round(number * 100_000) / 100_000 : null;
};

/** A state is no region: every beach here is in one. */
const REGION_FIELDS = ['suburb', 'town', 'village', 'hamlet', 'locality', 'city_district', 'municipality', 'city', 'county'] as const;

/** What was found, the sand first, then the bay, then whatever else carries the name. */
export const parseNominatim = (raw: unknown, wanted: string): BeachLookupMatch[] => {
    if (!Array.isArray(raw)) return [];
    const found = raw.flatMap((entry): Array<{ match: BeachLookupMatch; rank: number }> => {
        if (!entry || typeof entry !== 'object') return [];
        const place = entry as Record<string, unknown>;
        const latitude = degrees(place.lat, 90);
        const longitude = degrees(place.lon, 180);
        const label = text(place.display_name);
        if (latitude === null || longitude === null || !label) return [];
        const address = place.address && typeof place.address === 'object' ? place.address as Record<string, unknown> : {};
        const placeName = text(place.name) ?? label.split(',')[0].trim();
        const sand = place.type === 'beach';
        const water = sand || place.type === 'bay';
        const named = sameBeach(placeName, wanted);
        const known = knownBeach(water ? placeName : wanted, { latitude, longitude });
        return [{
            match: {
                // A surf club or a car park only says where: the beach keeps the name it was asked for.
                name: (water ? placeName : wanted).slice(0, 120),
                region: (REGION_FIELDS.map((field) => text(address[field])).find(Boolean) ?? known?.region ?? null)?.slice(0, 120) ?? null,
                latitude,
                longitude,
                label: label.slice(0, 300),
                exact: water,
                facingDirection: known?.facingDirection ?? null,
                popularityTier: known?.popularityTier ?? null,
            },
            rank: (sand ? 0 : water ? 1 : 4) + (named ? 0 : 2),
        }];
    });
    return found.sort((a, b) => a.rank - b.rank).map(({ match }) => match).slice(0, MAX_MATCHES);
};

const askNominatim = async (words: string, wanted: string): Promise<BeachLookupMatch[]> => inTurn(async () => {
    const response = await fetcher(nominatimUrl(words), {
        headers: { Accept: 'application/json', 'User-Agent': LOOKUP_USER_AGENT },
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return parseNominatim(await response.json(), wanted);
});

/** With "Beach" on the name, or without: OpenStreetMap has "Half Moon Bay", and "Mills Beach". */
export const otherSpelling = (name: string): string =>
    (/\bbeach$/i.test(name) ? name.replace(/\s*\bbeach$/i, '').trim() : `${name} Beach`);

// ─── Open-Meteo ────────────────────────────────────────────────────────────

/** Towns and suburbs only, so never `exact`. */
export const parseGeocoding = (raw: unknown, wanted: string, region: string | null): BeachLookupMatch[] => {
    const results = raw && typeof raw === 'object' ? (raw as { results?: unknown }).results : null;
    if (!Array.isArray(results)) return [];
    return results.flatMap((entry): BeachLookupMatch[] => {
        if (!entry || typeof entry !== 'object') return [];
        const place = entry as Record<string, unknown>;
        const latitude = degrees(place.latitude, 90);
        const longitude = degrees(place.longitude, 180);
        const name = text(place.name);
        if (latitude === null || longitude === null || !name) return [];
        // GeoNames has a Black Rock in South Australia too.
        if (!(region && AUSTRALIAN_STATE.test(region)) && place.admin1 !== DEFAULT_STATE) return [];
        const known = knownBeach(wanted, { latitude, longitude });
        return [{
            name: wanted,
            region: name,
            latitude,
            longitude,
            label: [name, text(place.admin2), text(place.admin1), 'Australia'].filter(Boolean).join(', ').slice(0, 300),
            exact: false,
            facingDirection: known?.facingDirection ?? null,
            popularityTier: known?.popularityTier ?? null,
        }];
    }).slice(0, MAX_MATCHES);
};

const askGeocoder = async (name: string, region: string | null): Promise<BeachLookupMatch[]> => {
    const place = region?.split(',')[0].trim();
    for (const words of [...new Set([name, otherSpelling(name), ...(place ? [place] : [])])]) {
        const url = `${GEOCODING_URL}?name=${encodeURIComponent(words)}&count=10&language=en&format=json&countryCode=AU`;
        const matches = parseGeocoding(await askOpenMeteo(url), name, region);
        if (matches.length > 0) return matches;
    }
    return [];
};

// ─── Looking up ────────────────────────────────────────────────────────────

const cache = new Map<string, { at: number; result: BeachLookupResult }>();

/** Tests answer in Nominatim's place; null restores the real service. */
export const setLookupFetcherForTests = (replacement: Fetcher | null): void => {
    fetcher = replacement ?? defaultFetcher;
    cache.clear();
    queue = Promise.resolve();
    lastAsked = 0;
};

/**
 * The places this beach could be, best first. An empty list means nobody knows
 * it; a BeachLookupError means neither service answered.
 */
export const lookupBeach = async (rawName: string, rawRegion?: string | null): Promise<BeachLookupResult> => {
    const name = rawName.replace(/\s+/g, ' ').trim();
    const region = rawRegion?.replace(/\s+/g, ' ').trim() || null;
    const key = `${name}|${region ?? ''}`.toLowerCase();
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < (hit.result.matches.length > 0 ? FOUND_CACHE_MS : EMPTY_CACHE_MS)) return hit.result;

    let result: BeachLookupResult = { matches: [], source: null };
    const failures: string[] = [];
    try {
        for (const spelling of [name, otherSpelling(name)]) {
            const matches = await askNominatim(searchWords(spelling, region), name);
            // A beach beats the railway station named after it: only keep looking for one.
            if (matches.some((match) => match.exact) || (result.matches.length === 0 && matches.length > 0)) {
                result = { matches, source: 'openstreetmap' };
            }
            if (result.matches.some((match) => match.exact)) break;
        }
    } catch (error) {
        failures.push('openstreetmap');
        logger.warn('beaches.lookup_failed', { service: 'openstreetmap', error: error instanceof Error ? error.message : String(error) });
    }
    if (result.matches.length === 0) {
        try {
            const matches = await askGeocoder(name, region);
            if (matches.length > 0) result = { matches, source: 'open_meteo' };
        } catch (error) {
            failures.push('open_meteo');
            logger.warn('beaches.lookup_failed', { service: 'open_meteo', error: error instanceof Error ? error.message : String(error) });
        }
    }
    if (result.matches.length === 0 && failures.length > 0) {
        if (failures.length === 2) throw new BeachLookupError('No geocoding service answered');
        // Half an answer is not remembered as "nobody knows it".
        return result;
    }

    cache.delete(key);
    cache.set(key, { at: Date.now(), result });
    for (const old of cache.keys()) {
        if (cache.size <= MAX_CACHED) break;
        cache.delete(old);
    }
    return result;
};
