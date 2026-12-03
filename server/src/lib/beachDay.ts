import type {
    BeachConditions,
    BeachCriteria,
    BeachDayAssessment,
    BeachDayPreference,
    BeachMissReason,
    BeachOutlook,
    BeachPopularityTier,
    BeachVerdict,
    BeachVerdictLevel,
    BeachVerdictReason,
    CompassPoint,
    CrowdLevel,
    FavouriteBeach,
    ForecastDay,
    QuietWindow,
    RankedBeach,
    SpellForecast,
    WaterQualityStatus,
    WindShelter,
} from '@openfamily/shared';
import { hasSeaData, pointKey, type BeachLocal, type BeachLocals } from './beachConditions';
import { isOceanReadingForBay } from './portPhillip';
import { isoWeekdayOf, naiveInZone } from './timeZone';

// Circe: the Next Good Beach Day. Plain arithmetic over the forecast and the
// family's Favourite Beaches, no AI and no scraping:
// - a day is good when its top temperature, rain chance, wind and weekday meet
//   the family's criteria;
// - beaches are ranked by how sheltered they are from the wind at the beach
//   itself (wind blowing off the land leaves the water calm near the shore),
//   with home's forecast standing in for a beach without a location;
// - the verdict adds up what is against the beach that day: rain, cold, heat,
//   an onshore wind, big waves, stormwater;
// - the crowd is estimated from how popular the beach is, the weekday and how
//   hot and sunny the day is, with the quietest hours to go;
// - the water quality badge follows EPA Victoria's 48-hour stormwater rule.

export const COMPASS_POINTS: readonly CompassPoint[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const POPULARITY_TIERS: readonly BeachPopularityTier[] = ['hidden_gem', 'local_favourite', 'popular_hub'];
export const BEACH_DAY_PREFERENCES: readonly BeachDayPreference[] = ['any', 'weekends', 'weekdays'];

export const BEACH_CRITERIA_DEFAULTS: Readonly<BeachCriteria> = Object.freeze({
    minTempC: 25,
    maxTempC: 34,
    maxRainChancePct: 20,
    maxWindKmh: 25,
    days: 'any',
    withinDays: 6,
    postRainMm: 2,
});

/** EPA Victoria's air and water quality map, with the Beach Report sites. */
export const EPA_MAP_URL = 'https://www.epa.vic.gov.au/check-air-and-water-quality?tab=map';

/** Below this, the wind does not change which beach is calmer. */
export const CALM_WIND_KMH = 12;

/** Degrees clockwise from north of a compass point. */
export const compassDegrees = (point: CompassPoint): number => COMPASS_POINTS.indexOf(point) * 45;

/** The nearest of the eight compass points to a bearing. */
export const compassPointOf = (degrees: number): CompassPoint =>
    COMPASS_POINTS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];

/** The angle between two bearings, 0 to 180. */
export const angularDistance = (a: number, b: number): number => {
    const d = Math.abs((((a - b) % 360) + 360) % 360);
    return d > 180 ? 360 - d : d;
};

// ─── Wind shelter ──────────────────────────────────────────────────────────

/**
 * How a beach sits in the wind. A beach facing W looks out to sea towards the
 * west: a westerly (wind FROM the west) blows straight in off the water
 * (onshore, choppy, exposed), an easterly blows off the land (offshore, calm
 * near the shore, sheltered). The score runs from 0 (onshore) to 1 (offshore).
 */
export const windShelter = (
    facing: CompassPoint,
    windFromDeg: number | null,
    windKmh: number | null,
): { shelter: WindShelter | null; score: number } => {
    if (windKmh === null) return { shelter: null, score: 0.5 };
    if (windKmh < CALM_WIND_KMH) return { shelter: 'calm', score: 1 };
    if (windFromDeg === null) return { shelter: null, score: 0.5 };
    const off = angularDistance(windFromDeg, compassDegrees(facing));
    const score = Math.round(((1 - Math.cos((off * Math.PI) / 180)) / 2) * 1000) / 1000;
    const shelter: WindShelter = off >= 112.5 ? 'sheltered' : off <= 67.5 ? 'exposed' : 'cross_shore';
    return { shelter, score };
};

// ─── Crowds ────────────────────────────────────────────────────────────────

const TIER_BASE: Record<BeachPopularityTier, number> = {
    hidden_gem: -1,
    local_favourite: 0.5,
    popular_hub: 1.5,
};

export const CROWD_ORDER: Record<CrowdLevel, number> = { quiet: 0, moderate: 1, busy: 2, packed: 3 };

/** Victoria's summer school holidays, roughly: 20 December to the end of January. */
export const isSummerHolidays = (day: string): boolean => {
    const monthDay = day.slice(5);
    return monthDay >= '12-20' || monthDay <= '01-31';
};

export interface CrowdInput {
    tier: BeachPopularityTier;
    /** YYYY-MM-DD */
    date: string;
    /** ISO weekday: Saturday 6, Sunday 7. */
    weekday: number;
    tempMaxC: number | null;
    rainChancePct: number | null;
    sunshineHours: number | null;
    uvIndexMax: number | null;
}

/**
 * The expected crowd and the quietest hours, from the beach's popularity, the
 * day of the week (and summer holidays) and the day's heat, sun and rain. A
 * guess, never a measurement: the Google Maps link shows the live crowd.
 */
export const estimateCrowd = (input: CrowdInput): { level: CrowdLevel; score: number; quietWindow: QuietWindow } => {
    let score = TIER_BASE[input.tier];
    if (input.weekday >= 6) score += 1;
    else if (isSummerHolidays(input.date)) score += 0.5;

    const hot = input.tempMaxC !== null && input.tempMaxC >= 30;
    if (input.tempMaxC !== null) {
        if (hot) score += 1;
        else if (input.tempMaxC >= 26) score += 0.5;
        else if (input.tempMaxC < 20) score -= 1;
    }
    if ((input.sunshineHours !== null && input.sunshineHours >= 10) || (input.uvIndexMax !== null && input.uvIndexMax >= 9)) {
        score += 0.5;
    }
    if (input.rainChancePct !== null) {
        if (input.rainChancePct >= 50) score -= 1;
        else if (input.rainChancePct >= 30) score -= 0.5;
    }

    const level: CrowdLevel = score < 1 ? 'quiet' : score < 2 ? 'moderate' : score < 3 ? 'busy' : 'packed';
    // Mornings stay quiet longest; on a hot day the crowd also stays later.
    const later = hot ? 1 : 0;
    const quietWindow: QuietWindow = level === 'quiet'
        ? { anyTime: true, beforeHour: null, afterHour: null }
        : level === 'moderate'
            ? { anyTime: false, beforeHour: 10, afterHour: 16 + later }
            : level === 'busy'
                ? { anyTime: false, beforeHour: 9, afterHour: 17 + later }
                : { anyTime: false, beforeHour: 8, afterHour: 18 + later };
    return { level, score: Math.round(score * 10) / 10, quietWindow };
};

// ─── Water quality ─────────────────────────────────────────────────────────

/**
 * The rain over the two days before a forecast day: measured for today and
 * tomorrow, forecast after that. `index` is the day's place in `forecast.days`.
 */
export const rainBefore = (forecast: Pick<SpellForecast, 'days' | 'recentRain'>, index: number): number => {
    const series = [...forecast.recentRain.map((day) => day.rainMm), ...forecast.days.map((day) => day.rainMm)];
    const at = index + forecast.recentRain.length;
    const total = (series[at - 1] ?? 0) + (series[at - 2] ?? 0);
    return Math.round(total * 10) / 10;
};

/** EPA's 48-hour rule: more than a light rain before the day means stormwater may still be in the bay. */
export const waterQualityFor = (rainBeforeMm: number, thresholdMm: number): WaterQualityStatus =>
    (rainBeforeMm > thresholdMm ? 'post_rain_caution' : 'dry_check_epa');

// ─── Good beach days ───────────────────────────────────────────────────────

export const isPreferredDay = (weekday: number, preference: BeachDayPreference): boolean =>
    preference === 'any' || (preference === 'weekends' ? weekday >= 6 : weekday <= 5);

/** One day against the criteria, with every reason it misses. */
export const assessBeachDay = (day: ForecastDay, criteria: BeachCriteria, rainBeforeMm: number): BeachDayAssessment => {
    const reasons: BeachMissReason[] = [];
    if (day.tempMaxC < criteria.minTempC) reasons.push('too_cool');
    if (day.tempMaxC > criteria.maxTempC) reasons.push('too_hot');
    if (day.rainChancePct > criteria.maxRainChancePct) reasons.push('rain');
    if (day.windMaxKmh > criteria.maxWindKmh) reasons.push('wind');
    if (!isPreferredDay(day.weekday, criteria.days)) reasons.push('day');
    return {
        day,
        matches: reasons.length === 0,
        reasons,
        waterQuality: waterQualityFor(rainBeforeMm, criteria.postRainMm),
        rainBeforeMm,
    };
};

/** Today and the days ahead within the criteria's reach, each assessed. */
export const assessBeachDays = (forecast: Pick<SpellForecast, 'days' | 'recentRain'>, criteria: BeachCriteria): BeachDayAssessment[] =>
    forecast.days
        .slice(0, criteria.withinDays + 1)
        .map((day, index) => assessBeachDay(day, criteria, rainBefore(forecast, index)));

/** From 5 pm at home, today is no longer offered as the next good beach day. */
export const BEACH_CUTOFF_HOUR = 17;

export const isPastBeachCutoff = (now: Date, zone: string): boolean =>
    Number(naiveInZone(now, zone).slice(11, 13)) >= BEACH_CUTOFF_HOUR;

/** The days that may still be the next good one: not today once it is over. */
export const daysStillToCome = (
    assessed: readonly BeachDayAssessment[],
    today: string,
    todayIsOver: boolean,
): BeachDayAssessment[] => assessed.filter((assessment) => !(todayIsOver && assessment.day.date === today));

// ─── Verdict ───────────────────────────────────────────────────────────────

export interface VerdictInput {
    tempMaxC: number;
    rainChancePct: number;
    /** The wind now, or the day's strongest for a day ahead. */
    windKmh: number;
    weatherCode: number;
    shelter: WindShelter | null;
    waveHeightM: number | null;
    waterQuality: WaterQualityStatus | null;
}

/** How much each thing counts against the beach: 2 is enough to make a day only fair. */
export const beachVerdict = (input: VerdictInput, criteria: BeachCriteria): BeachVerdict => {
    const against: Array<[BeachVerdictReason, number]> = [];
    const add = (reason: BeachVerdictReason, weight: number) => { if (weight > 0) against.push([reason, weight]); };

    add('storm', input.weatherCode >= 95 ? 3 : 0);
    add('rain', input.rainChancePct >= 60 ? 2 : input.rainChancePct > criteria.maxRainChancePct ? 1 : 0);
    add('too_cool', input.tempMaxC < criteria.minTempC - 5 ? 2 : input.tempMaxC < criteria.minTempC ? 1 : 0);
    add('too_hot', input.tempMaxC > criteria.maxTempC ? 1 : 0);
    if (input.shelter === 'exposed') add('exposed', input.windKmh >= 30 ? 2 : 1);
    else add('windy', input.windKmh > criteria.maxWindKmh ? 1 : 0);
    add('rough_water', input.waveHeightM === null ? 0 : input.waveHeightM >= 1.5 ? 2 : input.waveHeightM >= 1 ? 1 : 0);
    add('post_rain', input.waterQuality === 'post_rain_caution' ? 2 : 0);

    const total = against.reduce((sum, [, weight]) => sum + weight, 0);
    const level: BeachVerdictLevel = total === 0 ? 'great' : total === 1 ? 'good' : total === 2 ? 'fair' : 'poor';
    return { level, reasons: [...against].sort((a, b) => b[1] - a[1]).map(([reason]) => reason) };
};

// ─── Links and ranking ─────────────────────────────────────────────────────

const isEpaLink = (link: string): boolean => {
    try {
        const url = new URL(link);
        return url.protocol === 'https:' && (url.hostname === 'epa.vic.gov.au' || url.hostname.endsWith('.epa.vic.gov.au'));
    } catch {
        return false;
    }
};

/** The beach's own EPA page when its saved link is one, else the EPA map. */
export const epaUrlFor = (beach: Pick<FavouriteBeach, 'customLink'>): string =>
    (beach.customLink && isEpaLink(beach.customLink) ? beach.customLink : EPA_MAP_URL);

/** Google Maps search for the beach: its place card shows Popular Times and live busyness. */
export const mapsUrlFor = (beach: Pick<FavouriteBeach, 'name' | 'region'>): string => {
    const words = [beach.name, beach.region?.trim() || 'VIC'].filter(Boolean).join(' ');
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(words)}`;
};

/** What an outlook needs to know of a beach: a favourite, or one only suggested. */
export type BeachPlace = Pick<FavouriteBeach, 'name' | 'region' | 'facingDirection' | 'popularityTier' | 'customLink' | 'latitude' | 'longitude'>;

export interface OutlookDay {
    /** YYYY-MM-DD */
    date: string;
    /** The date is today at home: the wind and sea of right now are used. */
    live: boolean;
    /** Home's forecast for the date, for a beach without its own. */
    home: ForecastDay | null;
    /** The rain at home over the two days before. */
    homeRainBeforeMm: number | null;
    criteria: BeachCriteria;
    locals: BeachLocals;
}

const conditionsOf = (beach: BeachPlace, { date, live, locals }: OutlookDay): BeachConditions => {
    const nothing = { date, live, fetchedAt: null, now: null, day: null, rainBeforeMm: null, marineStatus: 'unavailable', marine: null } as const;
    if (beach.latitude === null || beach.longitude === null) return { status: 'no_coordinates', ...nothing };
    const point = { latitude: beach.latitude, longitude: beach.longitude };
    const local: BeachLocal | undefined = locals.get(pointKey(point));
    const weather = local?.weather ?? null;
    const index = weather ? weather.days.findIndex((day) => day.date === date) : -1;
    const sea = local?.sea ? (live ? local.sea.now : local.sea.days.get(date) ?? null) : null;
    const elsewhere = isOceanReadingForBay(point, compassDegrees(beach.facingDirection), local?.sea?.cell ?? null);
    const marine = hasSeaData(sea) && !elsewhere ? sea : null;
    const own = weather && index >= 0;
    return {
        status: own ? 'ok' : 'unavailable',
        date,
        live,
        fetchedAt: own ? weather.fetchedAt : local?.sea?.fetchedAt ?? null,
        now: own && live ? weather.now : null,
        day: own ? weather.days[index] : null,
        rainBeforeMm: own ? (live ? weather.rain48hMm : rainBefore(weather, index)) : null,
        marineStatus: marine ? 'ok' : local?.sea ? 'no_data' : 'unavailable',
        marine,
    };
};

/** One beach on one day. */
export const outlookFor = (beach: BeachPlace, on: OutlookDay): BeachOutlook => {
    const conditions = conditionsOf(beach, on);
    const day = conditions.day ?? on.home;
    // Speed and direction always from the same reading.
    const wind = conditions.now && conditions.now.windKmh !== null
        ? { kmh: conditions.now.windKmh, from: conditions.now.windDirectionDeg }
        : { kmh: day?.windMaxKmh ?? null, from: day?.windDirectionDeg ?? null };
    const { shelter, score } = windShelter(beach.facingDirection, wind.from, wind.kmh);
    const rainBeforeMm = conditions.day ? conditions.rainBeforeMm : on.homeRainBeforeMm;
    const waterQuality = rainBeforeMm === null ? null : waterQualityFor(rainBeforeMm, on.criteria.postRainMm);
    const crowd = estimateCrowd({
        tier: beach.popularityTier,
        date: on.date,
        weekday: isoWeekdayOf(on.date),
        tempMaxC: day?.tempMaxC ?? null,
        rainChancePct: day?.rainChancePct ?? null,
        sunshineHours: day?.sunshineHours ?? null,
        uvIndexMax: day?.uvIndexMax ?? null,
    });
    return {
        shelter,
        shelterScore: score,
        verdict: day && wind.kmh !== null
            ? beachVerdict({
                tempMaxC: day.tempMaxC,
                rainChancePct: day.rainChancePct,
                windKmh: wind.kmh,
                weatherCode: Math.max(day.weatherCode, conditions.now?.weatherCode ?? 0),
                shelter,
                waveHeightM: conditions.marine?.waveHeightM ?? null,
                waterQuality,
            }, on.criteria)
            : null,
        waterQuality,
        conditions,
        crowd: crowd.level,
        quietWindow: crowd.quietWindow,
        epaUrl: epaUrlFor(beach),
        mapsUrl: mapsUrlFor(beach),
    };
};

const SHELTER_ORDER: Record<WindShelter | 'unknown', number> = { calm: 0, sheltered: 0, unknown: 1, cross_shore: 1, exposed: 2 };
const VERDICT_ORDER: Record<BeachVerdictLevel | 'unknown', number> = { great: 0, good: 1, fair: 2, unknown: 2, poor: 3 };

/**
 * Best first: out of the wind before across it before into it, then the better
 * verdict (a sheltered beach in the rain is no pick), the finer points of the
 * wind's angle, and the smaller crowd.
 */
export const compareOutlooks = (a: BeachOutlook, b: BeachOutlook): number =>
    SHELTER_ORDER[a.shelter ?? 'unknown'] - SHELTER_ORDER[b.shelter ?? 'unknown']
    || VERDICT_ORDER[a.verdict?.level ?? 'unknown'] - VERDICT_ORDER[b.verdict?.level ?? 'unknown']
    || b.shelterScore - a.shelterScore
    || CROWD_ORDER[a.crowd] - CROWD_ORDER[b.crowd];

/** The family's beaches for a day, best first. */
export const rankBeaches = (beaches: readonly FavouriteBeach[], on: OutlookDay): RankedBeach[] =>
    beaches
        .map((beach) => ({ beach, ...outlookFor(beach, on) }))
        .sort((a, b) => compareOutlooks(a, b) || a.beach.name.localeCompare(b.beach.name));
