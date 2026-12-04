import type { BeachMarine, BeachNow, ForecastDay } from '@openfamily/shared';
import logger from './logger';
import { askOpenMeteo, localNow, numberAt, parseOpenMeteo, round1 } from './weather';

// Circe: the real conditions at each beach, not at home. One beach or forty,
// Open-Meteo is asked twice: once for the weather and once for the sea, with
// every beach's coordinates in the same request. Each beach's answer is then
// kept 15 minutes on its own, so adding one only asks for that one.
//
// When Open-Meteo does not answer, the last reading stays (the app shows its
// age) for up to three hours, and the service is left alone for two minutes.

const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
const MARINE_URL = 'https://marine-api.open-meteo.com/v1/marine';
const FORECAST_DAYS = 7;

export const CONDITIONS_CACHE_MS = 15 * 60_000;
const FAILURE_REST_MS = 2 * 60_000;
const STALE_MS = 3 * 60 * 60_000;
/** "Refresh conditions", pressed over and over, still asks at most once a minute. */
const REFRESH_FLOOR_MS = 60_000;
const MAX_KEPT = 500;
/**
 * Each of the two requests (weather, sea) has its own limit and they run side
 * by side (Promise.all), so a slow one never holds the other, and a Cast a
 * Spell turn never waits on Open-Meteo for more than this.
 */
export const BEACH_CONDITIONS_TIMEOUT_MS = 8_000;

export interface BeachPoint {
    latitude: number;
    longitude: number;
}

/** The weather at one beach. */
export interface BeachWeather {
    fetchedAt: string;
    today: string;
    now: BeachNow;
    days: ForecastDay[];
    recentRain: Array<{ date: string; rainMm: number }>;
    /** The 48 hours up to now. */
    rain48hMm: number | null;
}

/** The sea at one beach: every value may be null inside a bay. */
export interface BeachSea {
    fetchedAt: string;
    /** The middle of the model's sea cell that was read, which may be kilometres off. */
    cell: BeachPoint | null;
    now: BeachMarine;
    days: ReadonlyMap<string, BeachMarine>;
}

export interface BeachLocal {
    weather: BeachWeather | null;
    sea: BeachSea | null;
}

export type BeachLocals = ReadonlyMap<string, BeachLocal>;

/** What a beach's conditions are filed under: about 100 metres. */
export const pointKey = ({ latitude, longitude }: BeachPoint): string => `${latitude.toFixed(3)},${longitude.toFixed(3)}`;

// ─── Asking ────────────────────────────────────────────────────────────────

const coordinates = (points: readonly BeachPoint[]): string =>
    `latitude=${points.map((point) => point.latitude.toFixed(4)).join(',')}`
    + `&longitude=${points.map((point) => point.longitude.toFixed(4)).join(',')}`;

export const beachWeatherUrl = (points: readonly BeachPoint[]): string =>
    `${WEATHER_URL}?${coordinates(points)}`
    + '&current=temperature_2m,wind_speed_10m,wind_gusts_10m,wind_direction_10m,uv_index,weather_code'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,'
    + 'wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,uv_index_max,sunshine_duration'
    + '&hourly=precipitation&past_hours=48&forecast_hours=1'
    + `&past_days=2&forecast_days=${FORECAST_DAYS}&timezone=auto&wind_speed_unit=kmh`;

export const beachMarineUrl = (points: readonly BeachPoint[]): string =>
    `${MARINE_URL}?${coordinates(points)}`
    + '&current=wave_height,swell_wave_height,swell_wave_direction,wave_period,sea_surface_temperature'
    + '&daily=wave_height_max,swell_wave_height_max,swell_wave_direction_dominant,wave_period_max'
    + '&hourly=sea_surface_temperature'
    + `&forecast_days=${FORECAST_DAYS}&timezone=auto&cell_selection=sea`;

/**
 * Open-Meteo answers one coordinate with an object and several with an array,
 * in the order asked. Always a list here, null where a place is missing.
 */
export const perPlace = (raw: unknown, count: number): Array<Record<string, unknown> | null> => {
    const list = Array.isArray(raw) ? raw : [raw];
    return Array.from({ length: count }, (_, index) => {
        const entry = list[index];
        return entry && typeof entry === 'object' && !Array.isArray(entry) && (entry as Record<string, unknown>).error !== true
            ? entry as Record<string, unknown>
            : null;
    });
};

// ─── Reading ───────────────────────────────────────────────────────────────

const part = (body: Record<string, unknown>, name: string): Record<string, unknown> => {
    const value = body[name];
    return value && typeof value === 'object' ? value as Record<string, unknown> : {};
};

const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const rounded = (value: number | null): number | null => (value === null ? null : Math.round(value));
const tenth = (value: number | null): number | null => (value === null ? null : round1(value));
const bearing = (value: number | null): number | null => (value === null ? null : Math.round(((value % 360) + 360) % 360) % 360);

/** The rain of the 48 hours up to now, hour by hour; null when no hour could be read. */
export const rainOfLast48h = (body: Record<string, unknown>, now: Date): number | null => {
    const hourly = part(body, 'hourly');
    const times = Array.isArray(hourly.time) ? hourly.time : [];
    const until = localNow(body, now);
    const from = localNow(body, new Date(now.getTime() - 48 * 60 * 60_000));
    let total: number | null = null;
    times.forEach((time, index) => {
        // Each value is the rain of the hour that ended then.
        if (typeof time !== 'string' || time <= from || time > until) return;
        const millimetres = numberAt(hourly.precipitation, index);
        if (millimetres !== null) total = (total ?? 0) + Math.max(0, millimetres);
    });
    return total === null ? null : round1(total);
};

export const parseBeachWeather = (body: Record<string, unknown>, fetchedAt: Date, now: Date): BeachWeather | null => {
    const daily = parseOpenMeteo(body, now);
    if (daily.days.length === 0) return null;
    const current = part(body, 'current');
    return {
        fetchedAt: fetchedAt.toISOString(),
        today: daily.today,
        now: {
            at: typeof current.time === 'string' ? current.time.slice(0, 16) : localNow(body, fetchedAt),
            tempC: tenth(number(current.temperature_2m)),
            windKmh: rounded(number(current.wind_speed_10m)),
            windGustKmh: rounded(number(current.wind_gusts_10m)),
            windDirectionDeg: bearing(number(current.wind_direction_10m)),
            uvIndex: tenth(number(current.uv_index)),
            weatherCode: rounded(number(current.weather_code)),
        },
        days: daily.days,
        recentRain: daily.recentRain,
        rain48hMm: rainOfLast48h(body, now) ?? daily.rainLast48hMm,
    };
};

const marineOf = (height: unknown, swell: unknown, direction: unknown, period: unknown, temperature: unknown): BeachMarine => ({
    waveHeightM: tenth(number(height)),
    swellHeightM: tenth(number(swell)),
    swellDirectionDeg: bearing(number(direction)),
    wavePeriodS: rounded(number(period)),
    seaTempC: tenth(number(temperature)),
});

/** The sea has something to say there: not so in many sheltered bay spots. */
export const hasSeaData = (marine: BeachMarine | null): marine is BeachMarine =>
    marine !== null && Object.values(marine).some((value) => value !== null);

export const parseBeachSea = (body: Record<string, unknown>, fetchedAt: Date): BeachSea => {
    const current = part(body, 'current');
    const daily = part(body, 'daily');
    const hourly = part(body, 'hourly');
    const hours = Array.isArray(hourly.time) ? hourly.time : [];
    /** The water early in the afternoon; the marine model has no daily value for it. */
    const waterOn = (date: string): number | null =>
        numberAt(hourly.sea_surface_temperature, hours.indexOf(`${date}T13:00`));
    const days = new Map<string, BeachMarine>();
    (Array.isArray(daily.time) ? daily.time : []).forEach((date, index) => {
        if (typeof date !== 'string') return;
        days.set(date, marineOf(
            numberAt(daily.wave_height_max, index),
            numberAt(daily.swell_wave_height_max, index),
            numberAt(daily.swell_wave_direction_dominant, index),
            numberAt(daily.wave_period_max, index),
            waterOn(date),
        ));
    });
    const latitude = number(body.latitude);
    const longitude = number(body.longitude);
    return {
        fetchedAt: fetchedAt.toISOString(),
        cell: latitude === null || longitude === null ? null : { latitude, longitude },
        now: marineOf(
            current.wave_height,
            current.swell_wave_height,
            current.swell_wave_direction,
            current.wave_period,
            current.sea_surface_temperature,
        ),
        days,
    };
};

// ─── Keeping ───────────────────────────────────────────────────────────────

interface Kept {
    body: Record<string, unknown> | null;
    /** When `body` was read. */
    fetchedAt: number;
    /** When Open-Meteo was last asked, answered or not. */
    askedAt: number;
    failed: boolean;
}

/** One of the two services, with its own memory: the weather stays when the sea cannot be read. */
class Source {
    private readonly kept = new Map<string, Kept>();
    private readonly asking = new Map<string, Promise<void>>();

    constructor(
        private readonly name: string,
        private readonly urlFor: (points: readonly BeachPoint[]) => string,
        private readonly timeoutMs: number,
    ) {}

    /** Asks for what is missing or old, in one request, and never twice at the same time. */
    async refresh(points: readonly BeachPoint[], now: Date, force: boolean): Promise<void> {
        const due = points.filter((point) => {
            const kept = this.kept.get(pointKey(point));
            if (!kept) return true;
            const age = now.getTime() - kept.askedAt;
            return age >= (force ? REFRESH_FLOOR_MS : kept.failed ? FAILURE_REST_MS : CONDITIONS_CACHE_MS);
        });
        const waiting = new Set(due.flatMap((point) => this.asking.get(pointKey(point)) ?? []));
        const mine = due.filter((point) => !this.asking.has(pointKey(point)));
        if (mine.length > 0) {
            const job = this.ask(mine, now).finally(() => mine.forEach((point) => this.asking.delete(pointKey(point))));
            mine.forEach((point) => this.asking.set(pointKey(point), job));
            waiting.add(job);
        }
        await Promise.all(waiting);
    }

    read(point: BeachPoint, now: Date): { body: Record<string, unknown>; fetchedAt: Date } | null {
        const kept = this.kept.get(pointKey(point));
        if (!kept?.body || now.getTime() - kept.fetchedAt > STALE_MS) return null;
        return { body: kept.body, fetchedAt: new Date(kept.fetchedAt) };
    }

    forget(): void {
        this.kept.clear();
        this.asking.clear();
    }

    private async ask(points: readonly BeachPoint[], now: Date): Promise<void> {
        let places: Array<Record<string, unknown> | null>;
        try {
            places = perPlace(await askOpenMeteo(this.urlFor(points), this.timeoutMs), points.length);
        } catch (error) {
            logger.warn('beaches.conditions_failed', { source: this.name, beaches: points.length, error: error instanceof Error ? error.message : String(error) });
            places = points.map(() => null);
        }
        const at = now.getTime();
        points.forEach((point, index) => {
            const key = pointKey(point);
            const body = places[index];
            const before = this.kept.get(key);
            this.kept.delete(key);
            this.kept.set(key, body
                ? { body, fetchedAt: at, askedAt: at, failed: false }
                : { body: before?.body ?? null, fetchedAt: before?.fetchedAt ?? 0, askedAt: at, failed: true });
        });
        // The longest unread go first: a Map keeps the order of writing.
        for (const key of this.kept.keys()) {
            if (this.kept.size <= MAX_KEPT) break;
            this.kept.delete(key);
        }
    }
}

const weather = new Source('weather', beachWeatherUrl, BEACH_CONDITIONS_TIMEOUT_MS);
const sea = new Source('marine', beachMarineUrl, BEACH_CONDITIONS_TIMEOUT_MS);

/** Tests start from nothing read. */
export const forgetBeachConditions = (): void => {
    weather.forget();
    sea.forget();
};

/**
 * The weather and the sea at each point, in at most two requests. Never
 * throws: what cannot be read is null. `force` is "Refresh conditions".
 */
export const fetchBeachConditions = async (
    points: readonly BeachPoint[],
    now: Date = new Date(),
    options: { force?: boolean } = {},
): Promise<BeachLocals> => {
    const unique = [...new Map(points.map((point) => [pointKey(point), point])).values()];
    if (unique.length === 0) return new Map();
    const force = options.force === true;
    // Side by side, each with its own limit: the weather never waits for the sea.
    await Promise.all([weather.refresh(unique, now, force), sea.refresh(unique, now, force)]);
    return new Map(unique.map((point): [string, BeachLocal] => {
        const air = weather.read(point, now);
        const water = sea.read(point, now);
        return [pointKey(point), {
            weather: air ? parseBeachWeather(air.body, air.fetchedAt, now) : null,
            sea: water ? parseBeachSea(water.body, water.fetchedAt) : null,
        }];
    }));
};

/** The points of the beaches that have a location. */
export const pointsOf = (beaches: ReadonlyArray<{ latitude: number | null; longitude: number | null }>): BeachPoint[] =>
    beaches.flatMap(({ latitude, longitude }) => (latitude === null || longitude === null ? [] : [{ latitude, longitude }]));
