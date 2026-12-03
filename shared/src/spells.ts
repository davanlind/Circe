// Circe Spells: the household's small automations, cast from the weather
// forecast and the pantry (rain on the washing, a hot day, a cold snap, strong
// wind, food to use up, the next good beach day), and the Favourite Beaches of
// the Beach Day panel. The contract between the server (lib/spells.ts,
// lib/beachDay.ts, routes/spells.ts) and the client (pages/Spells.tsx, the
// Kiosk's spell banner). Types only: imported with `import type`.

/** What a spell watches. Temperatures are °C and wind km/h on the wire; the client shows the household's units. */
export type SpellTriggerType = 'rain' | 'heat' | 'cold' | 'wind' | 'pantry_expiring' | 'beach_day';

/** What a spell does when it is cast: a Kiosk banner, a household to-do, or both. */
export type SpellActionType = 'banner' | 'task' | 'banner_and_task';

/** Which days count for the beach. */
export type BeachDayPreference = 'any' | 'weekends' | 'weekdays';

/** The eight points a beach faces (towards the water) or the wind comes from. */
export type CompassPoint = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

export type BeachPopularityTier = 'hidden_gem' | 'local_favourite' | 'popular_hub';

export type CrowdLevel = 'quiet' | 'moderate' | 'busy' | 'packed';

/**
 * How a beach sits in the day's wind: `sheltered` when the wind blows off the
 * land (offshore), `exposed` when it blows straight in from the water
 * (onshore), `cross_shore` in between, `calm` when the wind is too light to matter.
 */
export type WindShelter = 'calm' | 'sheltered' | 'cross_shore' | 'exposed';

/**
 * EPA Victoria's rule of thumb: stormwater carries pollution into the bay for
 * up to 48 hours after rain. `post_rain_caution` when the rain of the two days
 * before passed the light-rain threshold; otherwise the water may be fine, but
 * the EPA's forecast is still the word to check.
 */
export type WaterQualityStatus = 'post_rain_caution' | 'dry_check_epa';

/** Who added a rule or a beach (the household's D / M attribution). */
export interface SpellAuthor {
    name: string;
    initial: string;
}

/**
 * A spell's settings. One flat object; each trigger uses its own fields and
 * the server fills the rest of them with defaults:
 * - rain: `thresholdPct`, `withinDays`
 * - heat (forecast max at or above) and cold (forecast min at or below): `thresholdC`, `withinDays`
 * - wind: `thresholdKmh`, `withinDays`
 * - pantry_expiring: `withinDays`
 * - beach_day: the beach criteria, `withinDays`
 * `withinDays` counts days ahead of today: 0 is today only, 1 today and tomorrow.
 */
export interface SpellConfig {
    thresholdPct?: number;
    thresholdC?: number;
    thresholdKmh?: number;
    withinDays?: number;
    minTempC?: number;
    maxTempC?: number;
    maxRainChancePct?: number;
    maxWindKmh?: number;
    days?: BeachDayPreference;
    /** Rain (mm) over the two days before a beach day that triggers the post-rain caution. */
    postRainMm?: number;
    /** The to-do's title when the spell adds one (written in the family's language by the client). */
    taskTitle?: string | null;
}

/** The Next Good Beach Day criteria, complete. */
export interface BeachCriteria {
    minTempC: number;
    maxTempC: number;
    maxRainChancePct: number;
    maxWindKmh: number;
    days: BeachDayPreference;
    withinDays: number;
    postRainMm: number;
}

/** What a rule sees in the forecast or the pantry right now, without casting anything. */
export interface SpellStatus {
    /** It would be cast now (cooldown aside). */
    matched: boolean;
    /** The forecast (or the pantry) could be read. */
    available: boolean;
    /** The day it is about, or the closest day to it when nothing matches. */
    day: string | null;
    details: SpellCastDetails;
    /** The cooldown runs until then; nothing new is cast before. */
    cooldownUntil: string | null;
}

export interface SpellRule {
    id: string;
    enabled: boolean;
    name: string;
    triggerType: SpellTriggerType;
    config: SpellConfig;
    actionType: SpellActionType;
    cooldownHours: number;
    lastTriggeredAt: string | null;
    createdBy: SpellAuthor | null;
    createdAt: string;
    status: SpellStatus | null;
}

/** POST /api/spells/rules (all of it but `config` fields are optional), PUT /api/spells/rules/:id (any part). */
export interface SpellRuleInput {
    enabled?: boolean;
    name?: string;
    triggerType?: SpellTriggerType;
    config?: SpellConfig;
    actionType?: SpellActionType;
    cooldownHours?: number;
}

/** The facts a banner shows, in metric units: the client words and converts them. */
export interface SpellCastDetails {
    /** False for a "Test Rule Now" preview of a rule that would not be cast now. */
    matched: boolean;
    rainChancePct?: number;
    rainMm?: number;
    tempMaxC?: number;
    tempMinC?: number;
    windKmh?: number;
    windGustKmh?: number | null;
    windDirectionDeg?: number | null;
    /** The threshold the rule compares against (for "34° (over 32°)"). */
    threshold?: number;
    /** pantry_expiring: the food to use up, soonest first (at most 6). */
    items?: Array<{ name: string; expiresOn: string }>;
    itemCount?: number;
    /** beach_day: the best of the family's beaches that day. */
    beach?: { name: string; shelter: WindShelter | null; crowd: CrowdLevel } | null;
    waterQuality?: WaterQualityStatus;
    /** The forecast (or the pantry) could not be read: a test preview with no data. */
    unavailable?: boolean;
}

/** A cast spell, as the Kiosk banner shows it until dismissed or out of date. */
export interface SpellBanner {
    id: string;
    ruleId: string | null;
    ruleName: string;
    triggerType: SpellTriggerType;
    /** The day the spell is about (the rainy, hot or beach day), or null (pantry). */
    day: string | null;
    details: SpellCastDetails;
    /** Cast by "Test Rule Now": no to-do, gone after a few minutes. */
    isTest: boolean;
    /** False when the rule only adds a to-do (kept for the history, never shown). */
    showBanner: boolean;
    taskId: string | null;
    castAt: string;
    expiresAt: string;
}

/** POST /api/spells/rules/:id/test */
export interface SpellTestResult {
    matched: boolean;
    banner: SpellBanner;
    /** The rule would also add this to-do when cast for real (never added by a test). */
    taskTitle: string | null;
    cooldownUntil: string | null;
}

// ─── Forecast ──────────────────────────────────────────────────────────────

/** One day of the Open-Meteo forecast at home, in °C, mm and km/h. */
export interface ForecastDay {
    /** YYYY-MM-DD, local to home. */
    date: string;
    /** ISO weekday: Monday 1 … Sunday 7. */
    weekday: number;
    tempMaxC: number;
    tempMinC: number;
    rainChancePct: number;
    rainMm: number;
    windMaxKmh: number;
    windGustKmh: number | null;
    /** Where the wind comes from, degrees clockwise from north. */
    windDirectionDeg: number | null;
    uvIndexMax: number | null;
    sunshineHours: number | null;
    /** WMO weather code. */
    weatherCode: number;
}

export interface SpellForecast {
    status: 'ok' | 'unavailable';
    latitude: number;
    longitude: number;
    fetchedAt: string | null;
    /** Home's time zone (IANA), as Open-Meteo reports it. */
    timezone: string | null;
    /** Today at home. */
    today: string;
    /** Today first, then the days ahead (up to 7). */
    days: ForecastDay[];
    /** The rain measured on the two days before today, oldest first. */
    recentRain: Array<{ date: string; rainMm: number }>;
    /** Their sum: the rain of the last 48 hours (whole days). */
    rainLast48hMm: number | null;
}

// ─── Beaches ───────────────────────────────────────────────────────────────

export interface FavouriteBeach {
    id: string;
    name: string;
    region: string | null;
    /** Where the beach looks out to sea. */
    facingDirection: CompassPoint;
    vibeNotes: string | null;
    popularityTier: BeachPopularityTier;
    /** The EPA Beach Report site, as it is named on the EPA map. */
    epaSiteSlug: string | null;
    /** Any https page for the beach (its EPA site page, a surf report…). */
    customLink: string | null;
    /** Where it is, for its own live conditions; both null until it is looked up or typed in. */
    latitude: number | null;
    longitude: number | null;
    createdBy: SpellAuthor | null;
    createdAt: string;
}

export interface FavouriteBeachInput {
    name?: string;
    region?: string | null;
    facingDirection?: CompassPoint;
    vibeNotes?: string | null;
    popularityTier?: BeachPopularityTier;
    epaSiteSlug?: string | null;
    customLink?: string | null;
    /** Both or neither. */
    latitude?: number | null;
    longitude?: number | null;
}

/** One place found for a beach's name. */
export interface BeachLookupMatch {
    name: string;
    /** Suburb or town. */
    region: string | null;
    latitude: number;
    longitude: number;
    /** The whole address, to tell two beaches of one name apart. */
    label: string;
    /** False when only the suburb or a landmark was found: the pin needs a look. */
    exact: boolean;
    /** Known for the beaches on Circe's own list, else null: OpenStreetMap does not record it. */
    facingDirection: CompassPoint | null;
    popularityTier: BeachPopularityTier | null;
}

/** POST /api/circe/beaches/lookup { name, region? } */
export interface BeachLookupResult {
    /** Best first, at most five; empty when nothing was found. */
    matches: BeachLookupMatch[];
    source: 'openstreetmap' | 'open_meteo' | null;
}

// ─── Live conditions at a beach ────────────────────────────────────────────

/** What it is like there right now (°C, km/h). */
export interface BeachNow {
    /** Local time at the beach, YYYY-MM-DDTHH:mm. */
    at: string;
    tempC: number | null;
    windKmh: number | null;
    windGustKmh: number | null;
    /** Where the wind comes from, degrees clockwise from north. */
    windDirectionDeg: number | null;
    uvIndex: number | null;
    weatherCode: number | null;
}

/** The sea, from Open-Meteo's marine model. A sheltered bay spot may have none of it. */
export interface BeachMarine {
    waveHeightM: number | null;
    swellHeightM: number | null;
    /** Where the swell comes from. */
    swellDirectionDeg: number | null;
    wavePeriodS: number | null;
    seaTempC: number | null;
}

export interface BeachConditions {
    /** `no_coordinates`: the beach has no location yet, so home's forecast stands in for it. */
    status: 'ok' | 'no_coordinates' | 'unavailable';
    /** YYYY-MM-DD */
    date: string;
    /** The date is today: the wind and the sea are those of now, not the day's forecast. */
    live: boolean;
    fetchedAt: string | null;
    now: BeachNow | null;
    /** The day's forecast at the beach itself. */
    day: ForecastDay | null;
    /** Rain at the beach: the last 48 hours for today, the two days before for a later day. */
    rainBeforeMm: number | null;
    /** `no_data`: the marine model has no sea there (common inside the bays). */
    marineStatus: 'ok' | 'no_data' | 'unavailable';
    marine: BeachMarine | null;
}

export type BeachVerdictLevel = 'great' | 'good' | 'fair' | 'poor';

/** What counts against a beach on a day. */
export type BeachVerdictReason = 'storm' | 'rain' | 'too_cool' | 'too_hot' | 'exposed' | 'windy' | 'rough_water' | 'post_rain';

export interface BeachVerdict {
    level: BeachVerdictLevel;
    /** The worst first; empty for a great day. */
    reasons: BeachVerdictReason[];
}

/** The quietest hours at a beach: any time, or before `beforeHour` / after `afterHour` (24 h, local). */
export interface QuietWindow {
    anyTime: boolean;
    beforeHour: number | null;
    afterHour: number | null;
}

/** A beach on one day: its own wind, weather and sea where they are known, and what Circe makes of them. */
export interface BeachOutlook {
    /** Null when the day's wind is not known (no forecast). */
    shelter: WindShelter | null;
    /** 0 (wind straight onshore) to 1 (straight offshore, or calm); 0.5 when unknown. */
    shelterScore: number;
    /** Null without any forecast. */
    verdict: BeachVerdict | null;
    waterQuality: WaterQualityStatus | null;
    conditions: BeachConditions;
    crowd: CrowdLevel;
    quietWindow: QuietWindow;
    /** The EPA Beach Report link: the beach's own EPA page when saved, else the EPA map. */
    epaUrl: string;
    /** Google Maps search for the beach, where Popular Times show the live crowd. */
    mapsUrl: string;
}

export interface RankedBeach extends BeachOutlook {
    beach: FavouriteBeach;
}

/** The family's beaches for one day, the most sheltered first. */
export interface BeachRanking {
    /** The day at home against the family's criteria; null without a forecast. */
    assessment: BeachDayAssessment | null;
    beaches: RankedBeach[];
}

export type BeachMissReason = 'too_cool' | 'too_hot' | 'rain' | 'wind' | 'day';

/** One forecast day measured against the beach criteria. */
export interface BeachDayAssessment {
    day: ForecastDay;
    matches: boolean;
    reasons: BeachMissReason[];
    waterQuality: WaterQualityStatus;
    /** Rain over the two days before this day (measured or forecast). */
    rainBeforeMm: number;
}

/** GET /api/spells/beach-day (?refresh=1 asks Open-Meteo again) */
export interface BeachDayOverview {
    forecastStatus: 'ok' | 'unavailable';
    criteria: BeachCriteria;
    /** The Next Good Beach Day spell whose criteria these are, or null (defaults). */
    ruleId: string | null;
    /** It is past 5 pm at home: today no longer counts as the next good beach day. */
    todayIsOver: boolean;
    nextDay: BeachDayAssessment | null;
    days: BeachDayAssessment[];
    /** Every favourite beach as it is now. */
    today: BeachRanking;
    /** Every favourite beach on the next good day; null when no day in the forecast is one. */
    next: BeachRanking | null;
    /** When the oldest of the live conditions shown was read; null without any. */
    conditionsFetchedAt: string | null;
    epaMapUrl: string;
}

/** POST /api/spells/beaches/suggest: all of it is optional. */
export interface BeachSuggestionsRequest {
    /** What they feel like, in their own words. */
    vibe?: string;
    /** YYYY-MM-DD within the forecast; the next good beach day by default. */
    date?: string;
    language?: string;
}

/** What is asked of Gemini, checked. */
export interface BeachIdea {
    name: string;
    region: string;
    latitude: number;
    longitude: number;
    facingDirection: CompassPoint;
    popularityTier: BeachPopularityTier;
    vibeNotes: string;
    /** Gemini's sentence on why it fits (empty for Circe's own list, which gives `reasonKey`). */
    whyItFits: string;
    /** Circe's own list: why it was picked, worded by the app in the reader's language. */
    reasonKey?: 'sheltered' | 'similar_vibe' | 'local_classic';
}

export interface BeachSuggestion extends BeachIdea {
    /** Its real conditions on the day, read the same way as the favourites'. */
    outlook: BeachOutlook;
}

export interface BeachSuggestionsResult {
    /** The day the conditions are for; null without a forecast. */
    date: string | null;
    suggestions: BeachSuggestion[];
    /** `ai`: Gemini chose them; `built_in`: Circe's own short list of Victorian beaches (no key, or Gemini failed). */
    source: 'ai' | 'built_in';
    aiStatus: 'ok' | 'not_configured' | 'rate_limited' | 'unauthorized' | 'failed';
    model: string | null;
}
