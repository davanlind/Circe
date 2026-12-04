import type { ForecastDay, SpellForecast } from '@openfamily/shared';
import { OPENFAMILY_VERSION } from '../version';
import { dayInZone, isTimeZone, isoWeekdayOf, naiveInZone } from './timeZone';
import logger from './logger';

// Circe Spells: the forecast at home, read by the server from Open-Meteo, the
// same keyless service the Kiosk's weather card asks from the browser. Daily
// values only (°C, mm, km/h): the spells and the Beach Day panel compare days,
// not hours. Two past days come with it, for the 48-hour post-rain rule.
//
// One answer per home is kept 30 minutes in memory; a failure rests the home
// 5 minutes, so a scheduler run or a page reload never hammers the service.

const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
const CACHE_MS = 30 * 60_000;
const FAILURE_REST_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;
const PAST_DAYS = 2;
const FORECAST_DAYS = 7;
const USER_AGENT = `OpenFamily/${OPENFAMILY_VERSION} (Circe household spells)`;

const DAILY_FIELDS = [
    'weather_code',
    'temperature_2m_max',
    'temperature_2m_min',
    'precipitation_sum',
    'precipitation_probability_max',
    'wind_speed_10m_max',
    'wind_gusts_10m_max',
    'wind_direction_10m_dominant',
    'uv_index_max',
    'sunshine_duration',
] as const;

export const forecastUrl = (latitude: number, longitude: number): string =>
    `${OPEN_METEO_URL}?latitude=${latitude.toFixed(4)}&longitude=${longitude.toFixed(4)}`
    + `&daily=${DAILY_FIELDS.join(',')}`
    + `&past_days=${PAST_DAYS}&forecast_days=${FORECAST_DAYS}&timezone=auto&wind_speed_unit=kmh`;

export const numberAt = (series: unknown, index: number): number | null => {
    if (!Array.isArray(series)) return null;
    const value = series[index];
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
};

export const round1 = (value: number): number => Math.round(value * 10) / 10;

/** Today at home: from the zone Open-Meteo names, else from its UTC offset. */
export const homeToday = (body: Record<string, unknown>, now: Date): string => {
    if (isTimeZone(body.timezone)) return dayInZone(now, body.timezone);
    const offset = typeof body.utc_offset_seconds === 'number' ? body.utc_offset_seconds : 0;
    return new Date(now.getTime() + offset * 1000).toISOString().slice(0, 10);
};

/** What the clocks show where Open-Meteo looked: 'YYYY-MM-DDTHH:mm', as its own times are written. */
export const localNow = (body: Record<string, unknown>, now: Date): string => {
    if (isTimeZone(body.timezone)) return naiveInZone(now, body.timezone).slice(0, 16);
    const offset = typeof body.utc_offset_seconds === 'number' ? body.utc_offset_seconds : 0;
    return new Date(now.getTime() + offset * 1000).toISOString().slice(0, 16);
};

/**
 * Open-Meteo's daily answer as forecast days from today, plus the rain of the
 * two days before. Missing values become 0 (rain, chance, wind) so a gap never
 * passes for a perfect day; a day without temperatures is dropped.
 */
export const parseOpenMeteo = (
    raw: unknown,
    now: Date,
): Pick<SpellForecast, 'timezone' | 'today' | 'days' | 'recentRain' | 'rainLast48hMm'> => {
    const body = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const daily = body.daily && typeof body.daily === 'object' ? (body.daily as Record<string, unknown>) : {};
    const times = Array.isArray(daily.time) ? daily.time.filter((t): t is string => typeof t === 'string') : [];
    const today = homeToday(body, now);
    const timezone = isTimeZone(body.timezone) ? body.timezone : null;

    const days: ForecastDay[] = [];
    const recentRain: Array<{ date: string; rainMm: number }> = [];
    times.forEach((date, index) => {
        const rainMm = round1(Math.max(0, numberAt(daily.precipitation_sum, index) ?? 0));
        if (date < today) {
            recentRain.push({ date, rainMm });
            return;
        }
        const tempMaxC = numberAt(daily.temperature_2m_max, index);
        const tempMinC = numberAt(daily.temperature_2m_min, index);
        if (tempMaxC === null || tempMinC === null) return;
        const sunshine = numberAt(daily.sunshine_duration, index);
        days.push({
            date,
            weekday: isoWeekdayOf(date),
            tempMaxC: round1(tempMaxC),
            tempMinC: round1(tempMinC),
            rainChancePct: Math.round(Math.min(100, Math.max(0, numberAt(daily.precipitation_probability_max, index) ?? 0))),
            rainMm,
            windMaxKmh: Math.round(Math.max(0, numberAt(daily.wind_speed_10m_max, index) ?? 0)),
            windGustKmh: (() => {
                const gust = numberAt(daily.wind_gusts_10m_max, index);
                return gust === null ? null : Math.round(gust);
            })(),
            windDirectionDeg: (() => {
                const direction = numberAt(daily.wind_direction_10m_dominant, index);
                return direction === null ? null : Math.round(((direction % 360) + 360) % 360);
            })(),
            uvIndexMax: (() => {
                const uv = numberAt(daily.uv_index_max, index);
                return uv === null ? null : round1(uv);
            })(),
            // Seconds of sunshine in the day.
            sunshineHours: sunshine === null ? null : round1(sunshine / 3600),
            weatherCode: Math.round(numberAt(daily.weather_code, index) ?? 0),
        });
    });

    const lastTwo = recentRain.slice(-PAST_DAYS);
    return {
        timezone,
        today,
        days,
        recentRain: lastTwo,
        rainLast48hMm: lastTwo.length > 0 ? round1(lastTwo.reduce((sum, day) => sum + day.rainMm, 0)) : null,
    };
};

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
const defaultFetcher: Fetcher = (url, init) => fetch(url, init);
let fetcher: Fetcher = defaultFetcher;

interface CacheEntry { at: number; body: unknown | null }
const cache = new Map<string, CacheEntry>();

/** Tests answer in Open-Meteo's place; null restores the real service. */
export const setForecastFetcherForTests = (replacement: Fetcher | null): void => {
    fetcher = replacement ?? defaultFetcher;
    cache.clear();
};

/** One request to Open-Meteo, body included within 	imeoutMs; throws when it does not answer with JSON. */
export const askOpenMeteo = async (url: string, timeoutMs: number = TIMEOUT_MS): Promise<unknown> => {
    const response = await fetcher(url, {
        headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
};

const cacheKey = (latitude: number, longitude: number): string => `${latitude.toFixed(2)},${longitude.toFixed(2)}`;

/** The forecast at home; `status: 'unavailable'` (and no days) when Open-Meteo cannot be read. */
export const fetchForecast = async (latitude: number, longitude: number, now: Date = new Date()): Promise<SpellForecast> => {
    const key = cacheKey(latitude, longitude);
    const hit = cache.get(key);
    const fresh = hit && now.getTime() - hit.at < (hit.body ? CACHE_MS : FAILURE_REST_MS);
    let body: unknown | null = fresh ? hit!.body : null;
    let fetchedAt = fresh ? hit!.at : 0;

    if (!fresh) {
        try {
            body = await askOpenMeteo(forecastUrl(latitude, longitude));
            fetchedAt = now.getTime();
            cache.set(key, { at: fetchedAt, body });
        } catch (error) {
            logger.warn('spells.forecast_failed', { error: error instanceof Error ? error.message : String(error) });
            cache.set(key, { at: now.getTime(), body: null });
            body = null;
        }
    }

    const parsed = body ? parseOpenMeteo(body, now) : null;
    if (!parsed || parsed.days.length === 0) {
        return {
            status: 'unavailable',
            latitude,
            longitude,
            fetchedAt: null,
            timezone: parsed?.timezone ?? null,
            today: parsed?.today ?? now.toISOString().slice(0, 10),
            days: [],
            recentRain: [],
            rainLast48hMm: null,
        };
    }
    return { status: 'ok', latitude, longitude, fetchedAt: new Date(fetchedAt).toISOString(), ...parsed };
};
