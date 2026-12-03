import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FavouriteBeach } from '@openfamily/shared';
import {
    beachMarineUrl,
    beachWeatherUrl,
    fetchBeachConditions,
    forgetBeachConditions,
    parseBeachSea,
    parseBeachWeather,
    perPlace,
    pointKey,
    rainOfLast48h,
} from '../src/lib/beachConditions';
import { BEACH_CRITERIA_DEFAULTS, beachVerdict, daysStillToCome, isPastBeachCutoff, outlookFor, rankBeaches, type OutlookDay } from '../src/lib/beachDay';
import {
    BeachLookupError,
    LOOKUP_USER_AGENT,
    NOMINATIM_INTERVAL_MS,
    lookupBeach,
    nominatimUrl,
    otherSpelling,
    parseGeocoding,
    parseNominatim,
    searchWords,
    setLookupFetcherForTests,
} from '../src/lib/beachLookup';
import { KNOWN_BEACHES, alreadySaved, knownBeach, sameBeach } from '../src/lib/knownBeaches';
import { inPortPhillip } from '../src/lib/portPhillip';
import { setForecastFetcherForTests } from '../src/lib/weather';
import { BeachLookupSchema } from '../src/routes/beachLookup';

// The real conditions at each beach, without the network or the database:
// Open-Meteo's batched answers (an object for one beach, an array for several),
// a bay the marine model does not reach, the 5 pm cutoff, and finding a beach.

// Saturday 5 December 2026, 14:30 in Melbourne (UTC+11).
const NOW = new Date('2026-12-05T03:30:00Z');
const HALF_MOON = { latitude: -37.9688, longitude: 145.0108 };
const LORNE = { latitude: -38.5381, longitude: 143.9772 };

const DATES = ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
const hoursOf = (dates: string[]) => dates.flatMap((date) => Array.from({ length: 24 }, (_, hour) => `${date}T${String(hour).padStart(2, '0')}:00`));

const weatherBody = (over: { wind?: number; from?: number; max?: number; rainAt?: Record<string, number>; daily?: Record<string, unknown> } = {}) => {
    const hours = hoursOf(['2026-12-03', '2026-12-04', '2026-12-05']).filter((hour) => hour >= '2026-12-03T14:00' && hour <= '2026-12-05T14:00');
    return {
        timezone: 'Australia/Melbourne',
        utc_offset_seconds: 39600,
        current: {
            time: '2026-12-05T14:15', temperature_2m: 26.44, wind_speed_10m: over.wind ?? 22.4, wind_gusts_10m: 35.2,
            wind_direction_10m: over.from ?? 90, uv_index: 8.25, weather_code: 1,
        },
        hourly: { time: hours, precipitation: hours.map((hour) => over.rainAt?.[hour] ?? 0) },
        daily: {
            time: DATES,
            weather_code: [1, 1, 1, 2],
            temperature_2m_max: [22, 24, over.max ?? 28.6, 30],
            temperature_2m_min: [12, 13, 15, 16],
            precipitation_sum: [4, 1, 0, 0],
            precipitation_probability_max: [80, 30, 5, 10],
            wind_speed_10m_max: [20, 20, 24.2, 18],
            wind_gusts_10m_max: [30, 30, 40, 30],
            wind_direction_10m_dominant: [200, 200, 100, 270],
            uv_index_max: [8, 8, 10.2, 11],
            sunshine_duration: [30000, 30000, 46000, 46000],
            ...over.daily,
        },
    };
};

const marineBody = (value: number | null = 0.64) => {
    const hours = hoursOf(['2026-12-05', '2026-12-06']);
    const or = (number: number) => (value === null ? null : number);
    return {
        timezone: 'Australia/Melbourne',
        current: { time: '2026-12-05T14:15', wave_height: value, swell_wave_height: or(0.52), swell_wave_direction: or(218), wave_period: or(5.45), sea_surface_temperature: or(19.46) },
        hourly: { time: hours, sea_surface_temperature: hours.map((hour) => or(hour.endsWith('T13:00') ? 20.1 : 18)) },
        daily: {
            time: ['2026-12-05', '2026-12-06'], wave_height_max: [value, or(1.72)], swell_wave_height_max: [or(0.5), or(1.4)],
            swell_wave_direction_dominant: [or(218), or(225)], wave_period_max: [or(8), or(11.2)],
        },
    };
};

const asked: string[] = [];
/** Open-Meteo, answering as it does: one place is an object, several are an array. */
const openMeteo = (answer: (url: string, index: number, latitude: string) => unknown) =>
    setForecastFetcherForTests(async (url) => {
        asked.push(url);
        const places = new URL(url).searchParams.get('latitude')!.split(',');
        const bodies = places.map((latitude, index) => answer(url, index, latitude));
        return new Response(JSON.stringify(bodies.length === 1 ? bodies[0] : bodies), { status: 200 });
    });
const isMarine = (url: string) => url.startsWith('https://marine-api.open-meteo.com/v1/marine?');

const beach = (name: string, facingDirection: FavouriteBeach['facingDirection'], over: Partial<FavouriteBeach> = {}): FavouriteBeach => ({
    id: name, name, region: null, facingDirection, vibeNotes: null, popularityTier: 'local_favourite', epaSiteSlug: null, customLink: null,
    latitude: null, longitude: null, createdBy: null, createdAt: '2026-12-01T00:00:00.000Z', ...over,
});

beforeEach(() => {
    asked.length = 0;
    forgetBeachConditions();
});
afterEach(() => {
    vi.useRealTimers();
    setForecastFetcherForTests(null);
    setLookupFetcherForTests(null);
});

describe('Open-Meteo for several beaches at once', () => {
    it('puts every coordinate in one request, and asks the sea for sea cells', () => {
        const weather = new URL(beachWeatherUrl([HALF_MOON, LORNE]));
        expect(weather.pathname).toBe('/v1/forecast');
        expect([weather.searchParams.get('latitude'), weather.searchParams.get('longitude')]).toEqual(['-37.9688,-38.5381', '145.0108,143.9772']);
        expect(weather.searchParams.get('wind_speed_unit')).toBe('kmh');
        const marine = new URL(beachMarineUrl([HALF_MOON, LORNE]));
        expect([marine.host, marine.pathname, marine.searchParams.get('cell_selection')]).toEqual(['marine-api.open-meteo.com', '/v1/marine', 'sea']);
    });

    it('reads a single object and an array alike, and knows a place that is missing', () => {
        expect(perPlace({ a: 1 }, 1)).toEqual([{ a: 1 }]);
        expect(perPlace([{ a: 1 }], 1)).toEqual([{ a: 1 }]);
        expect(perPlace([{ a: 1 }, { a: 2 }], 2)).toEqual([{ a: 1 }, { a: 2 }]);
        expect(perPlace([{ a: 1 }], 2)).toEqual([{ a: 1 }, null]);
        expect(perPlace([null, { error: true, reason: 'No data' }, 'x'], 3)).toEqual([null, null, null]);
        expect(perPlace(undefined, 1)).toEqual([null]);
    });

    it('gives each beach its own answer, in two requests for all of them', async () => {
        openMeteo((url, index) => (isMarine(url) ? marineBody(index === 0 ? null : 1.2) : weatherBody({ max: index === 0 ? 28.6 : 21 })));
        const locals = await fetchBeachConditions([HALF_MOON, LORNE, HALF_MOON], NOW);
        expect(asked).toHaveLength(2);
        expect(locals.get(pointKey(HALF_MOON))?.weather?.days[0].tempMaxC).toBe(28.6);
        expect(locals.get(pointKey(LORNE))?.weather?.days[0].tempMaxC).toBe(21);
        expect(locals.get(pointKey(LORNE))?.sea?.now.waveHeightM).toBe(1.2);
        expect(locals.get(pointKey(HALF_MOON))?.sea?.now.waveHeightM).toBeNull();
    });

    it('reads one beach, which Open-Meteo answers without an array', async () => {
        openMeteo((url) => (isMarine(url) ? marineBody() : weatherBody()));
        const local = (await fetchBeachConditions([HALF_MOON], NOW)).get(pointKey(HALF_MOON));
        expect(local?.weather?.now).toEqual({
            at: '2026-12-05T14:15', tempC: 26.4, windKmh: 22, windGustKmh: 35, windDirectionDeg: 90, uvIndex: 8.3, weatherCode: 1,
        });
        expect(local?.weather?.days.map((day) => day.date)).toEqual(['2026-12-05', '2026-12-06']);
        expect(local?.sea?.now).toEqual({ waveHeightM: 0.6, swellHeightM: 0.5, swellDirectionDeg: 218, wavePeriodS: 5, seaTempC: 19.5 });
        expect(local?.sea?.days.get('2026-12-06')).toEqual({ waveHeightM: 1.7, swellHeightM: 1.4, swellDirectionDeg: 225, wavePeriodS: 11, seaTempC: 20.1 });
    });

    it('keeps an answer 15 minutes, asks only for the new beach, and refreshes on request', async () => {
        openMeteo((url) => (isMarine(url) ? marineBody() : weatherBody()));
        const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
        await fetchBeachConditions([HALF_MOON], NOW);
        await fetchBeachConditions([HALF_MOON], later(14));
        expect(asked).toHaveLength(2);
        await fetchBeachConditions([HALF_MOON, LORNE], later(14));
        expect(asked.slice(2).map((url) => new URL(url).searchParams.get('latitude'))).toEqual(['-38.5381', '-38.5381']);
        // A second tap within the minute changes nothing.
        await fetchBeachConditions([LORNE], later(14.5), { force: true });
        expect(asked).toHaveLength(4);
        await fetchBeachConditions([LORNE], later(15.5), { force: true });
        expect(asked).toHaveLength(6);
        await fetchBeachConditions([HALF_MOON], later(15));
        expect(asked).toHaveLength(8);
    });

    it('asks once when two screens want the same thing at the same time', async () => {
        openMeteo((url) => (isMarine(url) ? marineBody() : weatherBody()));
        await Promise.all([fetchBeachConditions([HALF_MOON, LORNE], NOW), fetchBeachConditions([LORNE], NOW)]);
        expect(asked).toHaveLength(2);
    });

    it('keeps the weather when the sea cannot be read, and the last reading when nothing can', async () => {
        openMeteo((url) => { if (isMarine(url)) throw new Error('down'); return weatherBody(); });
        const first = (await fetchBeachConditions([HALF_MOON], NOW)).get(pointKey(HALF_MOON));
        expect([first?.weather !== null, first?.sea]).toEqual([true, null]);
        setForecastFetcherForTests(async () => new Response('busy', { status: 503 }));
        const soon = (await fetchBeachConditions([HALF_MOON], new Date(NOW.getTime() + 20 * 60_000))).get(pointKey(HALF_MOON));
        expect(soon?.weather?.fetchedAt).toBe(NOW.toISOString());
        const tooOld = (await fetchBeachConditions([HALF_MOON], new Date(NOW.getTime() + 4 * 60 * 60_000))).get(pointKey(HALF_MOON));
        expect(tooOld).toEqual({ weather: null, sea: null });
    });

    it('asks for nothing without a beach', async () => {
        openMeteo(() => weatherBody());
        expect((await fetchBeachConditions([], NOW)).size).toBe(0);
        expect(asked).toEqual([]);
    });
});

describe('a beach inside the bay', () => {
    it('has a sea with every value null, and still a verdict', () => {
        const sea = parseBeachSea(marineBody(null), NOW);
        expect(sea.now).toEqual({ waveHeightM: null, swellHeightM: null, swellDirectionDeg: null, wavePeriodS: null, seaTempC: null });
        expect(sea.days.get('2026-12-05')).toEqual(sea.now);

        const weather = parseBeachWeather(weatherBody(), NOW, NOW);
        const locals = new Map([[pointKey(HALF_MOON), { weather, sea }]]);
        const on: OutlookDay = { date: '2026-12-05', live: true, home: null, homeRainBeforeMm: null, criteria: BEACH_CRITERIA_DEFAULTS, locals };
        const outlook = outlookFor(beach('Half Moon Bay', 'W', HALF_MOON), on);
        expect(outlook.conditions).toMatchObject({ status: 'ok', marineStatus: 'no_data', marine: null });
        expect(outlook.verdict).toEqual({ level: 'great', reasons: [] });
    });

    it('reads what there is when only part of it is null, or the answer is empty', () => {
        const body = marineBody();
        body.current.wave_height = null;
        expect(parseBeachSea(body, NOW).now).toMatchObject({ waveHeightM: null, seaTempC: 19.5 });
        expect(parseBeachSea({}, NOW).days.size).toBe(0);
        expect(parseBeachWeather({}, NOW, NOW)).toBeNull();
    });
});

describe('whose waves they are', () => {
    // The sea cells Open-Meteo answered with on 3 December 2026.
    const outlook = (name: string, cell: [number, number] | null) => {
        const { facingDirection, latitude, longitude } = knownBeach(name)!;
        const body = { ...marineBody(1.7), ...(cell ? { latitude: cell[0], longitude: cell[1] } : {}) };
        const at = { latitude, longitude };
        const locals = new Map([[pointKey(at), { weather: parseBeachWeather(weatherBody({ from: 180, wind: 8 }), NOW, NOW), sea: parseBeachSea(body, NOW) }]]);
        const { conditions, verdict } = outlookFor(beach(name, facingDirection, at), { date: '2026-12-05', live: true, home: null, homeRainBeforeMm: null, criteria: BEACH_CRITERIA_DEFAULTS, locals });
        return [conditions.marineStatus, conditions.marine?.waveHeightM ?? null, verdict?.level];
    };

    it('leaves the swell of Bass Strait out of the bay', () => {
        expect(outlook('Rosebud Beach', [-38.375, 144.792])).toEqual(['no_data', null, 'great']);
        expect(outlook('Sorrento Front Beach', [-38.375, 144.708])).toEqual(['no_data', null, 'great']);
    });

    it('keeps the readings of the bay for the bay, and of the ocean for the ocean', () => {
        for (const [name, cell] of [
            ['Half Moon Bay', [-38.042, 145.042]], ['Portarlington Beach', [-38.125, 144.708]], ['Mills Beach', [-38.208, 145.042]],
            ['Altona Beach', [-37.875, 144.875]], ['Frankston Beach', [-38.125, 145.042]], ['Torquay Front Beach', [-38.375, 144.292]],
            ['Point Leo Beach', [-38.458, 145.125]], ['Lorne Beach', [-38.625, 143.958]],
        ] as Array<[string, [number, number]]>) {
            expect([name, ...outlook(name, cell)]).toEqual([name, 'ok', 1.7, 'fair']);
        }
        // An answer that does not say where it was read is believed.
        expect(outlook('Rosebud Beach', null)[0]).toBe('ok');
    });

    it('knows the bay from the land and the ocean', () => {
        expect([inPortPhillip({ latitude: -38.1, longitude: 144.9 }), inPortPhillip({ latitude: -37.81, longitude: 144.96 }), inPortPhillip({ latitude: -38.42, longitude: 144.85 })]).toEqual([true, false, false]);
        // Every beach on Circe's own list has its place in Victoria.
        expect(KNOWN_BEACHES.every(({ latitude, longitude }) => latitude < -37 && latitude > -39.2 && longitude > 140.9 && longitude < 150)).toBe(true);
    });
});

describe('the rain of the last 48 hours', () => {
    it('counts the hours up to now at the beach, and no earlier ones', () => {
        const rainAt = { '2026-12-03T14:00': 5, '2026-12-03T15:00': 1.2, '2026-12-05T14:00': 0.6 };
        expect(rainOfLast48h(weatherBody({ rainAt }), NOW)).toBe(1.8);
        expect(rainOfLast48h({ timezone: 'Australia/Melbourne' }, NOW)).toBeNull();
    });

    it('warns at the beach it fell on, and not at the dry one', () => {
        const wet = parseBeachWeather(weatherBody({ rainAt: { '2026-12-04T09:00': 7 } }), NOW, NOW);
        const dry = parseBeachWeather(weatherBody(), NOW, NOW);
        const locals = new Map([[pointKey(LORNE), { weather: wet, sea: null }], [pointKey(HALF_MOON), { weather: dry, sea: null }]]);
        const on: OutlookDay = { date: '2026-12-05', live: true, home: null, homeRainBeforeMm: null, criteria: BEACH_CRITERIA_DEFAULTS, locals };
        const ranked = rankBeaches([beach('Lorne', 'W', LORNE), beach('Half Moon Bay', 'W', HALF_MOON)], on);
        expect(ranked.map((entry) => [entry.beach.name, entry.waterQuality, entry.verdict?.level])).toEqual([
            ['Half Moon Bay', 'dry_check_epa', 'great'],
            ['Lorne', 'post_rain_caution', 'fair'],
        ]);
    });
});

describe('ranking by each beach\'s own wind', () => {
    const local = (wind: number, from: number) => ({ weather: parseBeachWeather(weatherBody({ wind, from }), NOW, NOW), sea: null });

    it('uses the wind blowing there now, not the one at home', () => {
        // A westerly at home, but an easterly at Half Moon Bay.
        const home = parseBeachWeather(weatherBody(), NOW, NOW)!.days[0];
        const on: OutlookDay = {
            date: '2026-12-05', live: true, home: { ...home, windDirectionDeg: 270, windMaxKmh: 30 }, homeRainBeforeMm: 0, criteria: BEACH_CRITERIA_DEFAULTS,
            locals: new Map([[pointKey(HALF_MOON), local(25, 90)], [pointKey(LORNE), local(25, 90)]]),
        };
        const ranked = rankBeaches([beach('Lorne', 'E', LORNE), beach('No location', 'W'), beach('Half Moon Bay', 'W', HALF_MOON)], on);
        expect(ranked.map((entry) => [entry.beach.name, entry.shelter, entry.conditions.status])).toEqual([
            ['Half Moon Bay', 'sheltered', 'ok'],
            ['Lorne', 'exposed', 'ok'],
            ['No location', 'exposed', 'no_coordinates'],
        ]);
    });

    it('uses the day\'s forecast there for a day ahead', () => {
        const on: OutlookDay = {
            date: '2026-12-06', live: false, home: null, homeRainBeforeMm: null, criteria: BEACH_CRITERIA_DEFAULTS,
            locals: new Map([[pointKey(LORNE), local(40, 90)]]),
        };
        const outlook = outlookFor(beach('Lorne', 'E', LORNE), on);
        // 18 km/h from the west on the 6th: off the land.
        expect([outlook.shelter, outlook.conditions.now, outlook.conditions.rainBeforeMm]).toEqual(['sheltered', null, 1]);
    });

    it('never puts a soaked beach above a fine one for its shelter alone', () => {
        const storm = { weather: parseBeachWeather(weatherBody({ daily: { weather_code: [1, 1, 95, 1], precipitation_probability_max: [0, 0, 90, 0] } }), NOW, NOW), sea: null };
        const on: OutlookDay = {
            date: '2026-12-05', live: true, home: null, homeRainBeforeMm: null, criteria: BEACH_CRITERIA_DEFAULTS,
            locals: new Map([[pointKey(LORNE), storm], [pointKey(HALF_MOON), local(22, 70)]]),
        };
        const ranked = rankBeaches([beach('Lorne', 'W', LORNE), beach('Half Moon Bay', 'W', HALF_MOON)], on);
        expect(ranked.map((entry) => [entry.beach.name, entry.verdict?.level])).toEqual([['Half Moon Bay', 'great'], ['Lorne', 'poor']]);
        expect(ranked[1].verdict?.reasons[0]).toBe('storm');
    });

    it('adds up what is against a beach', () => {
        const fine = { tempMaxC: 28, rainChancePct: 5, windKmh: 15, weatherCode: 1, shelter: 'sheltered', waveHeightM: null, waterQuality: 'dry_check_epa' } as const;
        const verdict = (over: object) => beachVerdict({ ...fine, ...over }, BEACH_CRITERIA_DEFAULTS);
        expect(verdict({})).toEqual({ level: 'great', reasons: [] });
        expect(verdict({ tempMaxC: 23 })).toEqual({ level: 'good', reasons: ['too_cool'] });
        expect(verdict({ shelter: 'exposed', windKmh: 32 })).toEqual({ level: 'fair', reasons: ['exposed'] });
        expect(verdict({ tempMaxC: 23, waveHeightM: 1.8 })).toEqual({ level: 'poor', reasons: ['rough_water', 'too_cool'] });
    });
});

describe('the 5 pm cutoff', () => {
    it('is 5 pm on the clocks at home, daylight saving or not', () => {
        const past = (instant: string, zone = 'Australia/Melbourne') => isPastBeachCutoff(new Date(instant), zone);
        // Summer, UTC+11.
        expect([past('2026-12-05T05:59:59Z'), past('2026-12-05T06:00:00Z'), past('2026-12-05T12:59:00Z')]).toEqual([false, true, true]);
        // Just after midnight a new day begins.
        expect(past('2026-12-05T13:00:00Z')).toBe(false);
        // Winter, UTC+10.
        expect([past('2026-07-05T06:59:00Z'), past('2026-07-05T07:00:00Z')]).toEqual([false, true]);
        // Perth is three hours behind.
        expect(past('2026-12-05T06:00:00Z', 'Australia/Perth')).toBe(false);
    });

    it('leaves today out of the days still to come, and only today', () => {
        const days = ['2026-12-05', '2026-12-06'].map((date) => ({ day: { date } })) as any;
        const dates = (over: boolean) => daysStillToCome(days, '2026-12-05', over).map((entry) => entry.day.date);
        expect(dates(false)).toEqual(['2026-12-05', '2026-12-06']);
        expect(dates(true)).toEqual(['2026-12-06']);
    });
});

describe('finding a beach', () => {
    const place = (name: string, type: string, over: Record<string, unknown> = {}) => ({
        lat: '-38.1961364', lon: '145.0662460', class: 'natural', type, name, display_name: `${name}, Mount Eliza, Melbourne, Victoria, 3930, Australia`,
        address: { suburb: 'Mount Eliza', city: 'Melbourne', state: 'Victoria' }, ...over,
    });

    it('looks in Victoria unless the region names another state, and never sends more than the words', () => {
        expect(searchWords('Sunnyside North Beach', null)).toBe('Sunnyside North Beach, Victoria, Australia');
        expect(searchWords('Half Moon Bay', 'Black Rock')).toBe('Half Moon Bay, Black Rock, Victoria, Australia');
        expect(searchWords('Main Beach', 'Byron Bay, NSW')).toBe('Main Beach, Byron Bay, NSW, Australia');
        expect(nominatimUrl('Mills Beach, Victoria, Australia')).toMatch(/^https:\/\/nominatim\.openstreetmap\.org\/search\?format=json&.*q=Mills%20Beach%2C%20Victoria%2C%20Australia$/);
        expect([otherSpelling('Half Moon Bay'), otherSpelling('Half Moon Bay Beach')]).toEqual(['Half Moon Bay Beach', 'Half Moon Bay']);
        expect(LOOKUP_USER_AGENT).toMatch(/^Circe\//);
    });

    it('prefers the sand to the railway station named after it', () => {
        const found = parseNominatim([place('Brighton Beach', 'station'), place('Brighton Beach', 'beach', { lat: '-37.9290914', lon: '144.9897743' })], 'Brighton Beach');
        expect(found.map((match) => match.exact)).toEqual([true, false]);
        expect(found[0]).toMatchObject({ latitude: -37.92909, longitude: 144.98977, facingDirection: 'W', popularityTier: 'popular_hub', region: 'Mount Eliza' });
        // The station is 35 km from the beach Circe knows: no guess about that one.
        expect(found[1].facingDirection).toBeNull();
        // Without a suburb on the map: the one Circe knows, or none. Never "Victoria".
        const bare = { address: { state: 'Victoria' } };
        expect(parseNominatim([place('Half Moon Bay', 'bay', { ...bare, lat: '-37.96764', lon: '145.01016' }), place('Half Moon Bay', 'bay', bare)], 'Half Moon Bay').map((match) => match.region)).toEqual(['Black Rock', null]);
        expect(parseNominatim([place('X', 'beach', { lat: 'north' }), null, 'x'], 'X')).toEqual([]);
        expect(parseNominatim({ error: 'no' }, 'X')).toEqual([]);
    });

    it('takes only Victorian towns from Open-Meteo, as an approximate place', () => {
        const raw = { results: [
            { name: 'Black Rock', latitude: -32.8, longitude: 138.7, admin1: 'South Australia' },
            { name: 'Black Rock', latitude: -37.97357, longitude: 145.01636, admin1: 'Victoria', admin2: 'Bayside' },
        ] };
        expect(parseGeocoding(raw, 'Half Moon Bay', 'Black Rock')).toEqual([
            { name: 'Half Moon Bay', region: 'Black Rock', latitude: -37.97357, longitude: 145.01636, label: 'Black Rock, Bayside, Victoria, Australia', exact: false, facingDirection: 'W', popularityTier: 'local_favourite' },
        ]);
        expect(parseGeocoding({}, 'X', null)).toEqual([]);
    });

    it('asks Nominatim at most once a second, with Circe\'s name, and remembers the answer', async () => {
        vi.useFakeTimers();
        const at: number[] = [];
        setLookupFetcherForTests(async (_url, init) => {
            at.push(Date.now());
            expect((init.headers as Record<string, string>)['User-Agent']).toBe(LOOKUP_USER_AGENT);
            return new Response(JSON.stringify([place('Some Beach', 'beach')]), { status: 200 });
        });
        const all = Promise.all(['One Beach', 'Two Beach', 'Three Beach'].map((name) => lookupBeach(name)));
        await vi.advanceTimersByTimeAsync(5000);
        await all;
        expect(at).toHaveLength(3);
        expect(at[1] - at[0]).toBeGreaterThanOrEqual(NOMINATIM_INTERVAL_MS);
        expect(at[2] - at[1]).toBeGreaterThanOrEqual(NOMINATIM_INTERVAL_MS);
        expect((await lookupBeach('  one   beach ')).matches[0].exact).toBe(true);
        expect(at).toHaveLength(3);
    });

    it('falls back on Open-Meteo, and says so when nobody answers', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
        setLookupFetcherForTests(async () => new Response('[]', { status: 200 }));
        setForecastFetcherForTests(async () => new Response(JSON.stringify({ results: [{ name: 'Lorne', latitude: -38.54, longitude: 143.97, admin1: 'Victoria' }] }), { status: 200 }));
        const found = lookupBeach('Lorne Secret Beach');
        await vi.advanceTimersByTimeAsync(3000);
        expect(await found).toMatchObject({ source: 'open_meteo', matches: [{ name: 'Lorne Secret Beach', region: 'Lorne', exact: false }] });

        setLookupFetcherForTests(async () => new Response('', { status: 503 }));
        setForecastFetcherForTests(async () => { throw new Error('offline'); });
        await expect(lookupBeach('Lorne Secret Beach')).rejects.toBeInstanceOf(BeachLookupError);
    });

    it('refuses a request without a name', () => {
        expect(BeachLookupSchema.safeParse({ name: 'Mills Beach', region: null }).success).toBe(true);
        for (const body of [{}, { name: ' ' }, { name: 'x'.repeat(121) }, { name: 'Mills', region: 4 }]) {
            expect(BeachLookupSchema.safeParse(body).success).toBe(false);
        }
    });

    it('tells one beach from another', () => {
        expect(sameBeach('St. Kilda', 'Saint Kilda Beach')).toBe(true);
        expect(sameBeach('Beach', 'The Beach')).toBe(false);
        expect(sameBeach('Mills Beach', 'Mothers Beach')).toBe(false);
        expect(knownBeach('half moon bay', { latitude: -38.35, longitude: 144.3 })).toBeNull();
        const saved = [{ name: 'Half Moon Bay', ...HALF_MOON }];
        expect(alreadySaved(saved, { name: 'Half Moon Bay Beach', latitude: null, longitude: null })).toBe(saved[0]);
        expect(alreadySaved(saved, { name: 'Half Moon Bay', latitude: -38.35, longitude: 144.3 })).toBeNull();
    });
});
