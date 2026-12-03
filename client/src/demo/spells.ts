// The static demo's Circe Spells (mirrors server/src/routes/spells.ts): four
// starter spells, a Next Good Beach Day three days out under a light
// north-easterly, five Favourite Beaches with conditions for today and for that
// day, a beach banner on the Kiosk, a small map for Find Beach and Circe's own
// list for the suggestions. Nothing is fetched and no spell is evaluated: the
// answers are a fixed, believable week, a little different at each beach.
import type {
    BeachConditions,
    BeachDayAssessment,
    BeachDayOverview,
    BeachIdea,
    BeachLookupMatch,
    BeachLookupResult,
    BeachMarine,
    BeachOutlook,
    BeachPopularityTier,
    BeachRanking,
    BeachSuggestionsResult,
    BeachVerdictReason,
    CompassPoint,
    CrowdLevel,
    FavouriteBeach,
    ForecastDay,
    SpellBanner,
    SpellForecast,
    SpellCastDetails,
    SpellRule,
    SpellStatus,
    WindShelter,
} from '@openfamily/shared';

type Json = Record<string, unknown>;
const ok = <T,>(data: T) => ({ success: true, data });

const day = (offset: number): string => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const weekday = (offset: number): number => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return ((date.getDay() + 6) % 7) + 1;
};
const hoursFromNow = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const uid = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `id-${Math.random().toString(36).slice(2)}`);

// A Melbourne week in early summer: a wet start, a hot day, then the good one.
const WEEK: ForecastDay[] = [
    { tempMaxC: 22, tempMinC: 13, rainChancePct: 65, rainMm: 4.2, windMaxKmh: 24, windGustKmh: 41, windDirectionDeg: 200, uvIndexMax: 7, sunshineHours: 5.5, weatherCode: 61 },
    { tempMaxC: 24, tempMinC: 14, rainChancePct: 20, rainMm: 0.2, windMaxKmh: 30, windGustKmh: 52, windDirectionDeg: 250, uvIndexMax: 9, sunshineHours: 9.1, weatherCode: 2 },
    { tempMaxC: 36, tempMinC: 21, rainChancePct: 10, rainMm: 0, windMaxKmh: 33, windGustKmh: 60, windDirectionDeg: 340, uvIndexMax: 11, sunshineHours: 12.4, weatherCode: 1 },
    { tempMaxC: 29, tempMinC: 17, rainChancePct: 5, rainMm: 0, windMaxKmh: 18, windGustKmh: 31, windDirectionDeg: 45, uvIndexMax: 11, sunshineHours: 12.8, weatherCode: 0 },
    { tempMaxC: 27, tempMinC: 16, rainChancePct: 15, rainMm: 0, windMaxKmh: 22, windGustKmh: 38, windDirectionDeg: 120, uvIndexMax: 10, sunshineHours: 11.2, weatherCode: 1 },
    { tempMaxC: 21, tempMinC: 12, rainChancePct: 55, rainMm: 3.1, windMaxKmh: 38, windGustKmh: 65, windDirectionDeg: 230, uvIndexMax: 6, sunshineHours: 4.2, weatherCode: 80 },
    { tempMaxC: 23, tempMinC: 11, rainChancePct: 25, rainMm: 0.4, windMaxKmh: 26, windGustKmh: 44, windDirectionDeg: 210, uvIndexMax: 8, sunshineHours: 8.4, weatherCode: 2 },
].map((d, i) => ({ ...d, date: day(i), weekday: weekday(i) }));

const forecast = (): SpellForecast => ({
    status: 'ok',
    latitude: -37.9667,
    longitude: 145.1833,
    fetchedAt: new Date().toISOString(),
    timezone: 'Australia/Melbourne',
    today: day(0),
    days: WEEK,
    recentRain: [{ date: day(-2), rainMm: 0 }, { date: day(-1), rainMm: 0.6 }],
    rainLast48hMm: 0.6,
});

const author = { name: 'Dave', initial: 'D' };

let beaches: FavouriteBeach[] = [
    { id: 'b-mordi', name: 'Mordialloc Beach', region: 'Mordialloc', facingDirection: 'SW', vibeNotes: 'creek mouth, pier, fish and chips, calm bay water', popularityTier: 'local_favourite', epaSiteSlug: 'Mordialloc', customLink: null, latitude: -38.0054, longitude: 145.081, createdBy: author, createdAt: hoursFromNow(-400) },
    { id: 'b-halfmoon', name: 'Half Moon Bay', region: 'Black Rock', facingDirection: 'W', vibeNotes: 'quiet, rocky shoreline, calm bay water, snorkelling', popularityTier: 'hidden_gem', epaSiteSlug: 'Black Rock', customLink: null, latitude: -37.9688, longitude: 145.0108, createdBy: { name: 'Mel', initial: 'M' }, createdAt: hoursFromNow(-380) },
    { id: 'b-mills', name: 'Mills Beach', region: 'Mornington', facingDirection: 'NW', vibeNotes: 'bathing boxes, shallow water for the kids', popularityTier: 'local_favourite', epaSiteSlug: null, customLink: null, latitude: -38.2116, longitude: 145.0479, createdBy: author, createdAt: hoursFromNow(-300) },
    // Still without a location: how the beaches of an older Circe look.
    { id: 'b-stkilda', name: 'St Kilda Beach', region: 'St Kilda', facingDirection: 'W', vibeNotes: 'pier, cafes, lively', popularityTier: 'popular_hub', epaSiteSlug: 'St Kilda', customLink: null, latitude: null, longitude: null, createdBy: { name: 'Mel', initial: 'M' }, createdAt: hoursFromNow(-200) },
    { id: 'b-ptleo', name: 'Point Leo Beach', region: 'Mornington Peninsula', facingDirection: 'S', vibeNotes: 'surf beach, wide sand, rock platforms', popularityTier: 'local_favourite', epaSiteSlug: null, customLink: null, latitude: -38.4236, longitude: 145.0735, createdBy: author, createdAt: hoursFromNow(-100) },
];

const EPA_MAP_URL = 'https://www.epa.vic.gov.au/check-air-and-water-quality?tab=map';

// ── Make-believe conditions ──────────────────────────────────────────────────

const COMPASS: readonly CompassPoint[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const CROWDS: readonly CrowdLevel[] = ['quiet', 'moderate', 'busy', 'packed'];
const RAIN_BEFORE = [0.6, 4.8, 4.4, 0.2, 0, 0, 3.1];

type Place = Pick<FavouriteBeach, 'name' | 'region' | 'facingDirection' | 'popularityTier' | 'latitude' | 'longitude'> & { customLink?: string | null };

const clock = (): string => `${String(new Date().getHours()).padStart(2, '0')}:${String(new Date().getMinutes()).padStart(2, '0')}`;

const conditionsAt = (place: Place, index: number): BeachConditions => {
    const live = index === 0;
    const base = { date: day(index), live, fetchedAt: null, now: null, day: null, rainBeforeMm: null, marineStatus: 'unavailable', marine: null } as const;
    if (place.latitude === null || place.longitude === null) return { status: 'no_coordinates', ...base };
    // Further from the city: a little cooler and windier. South of the peninsula there is surf.
    const away = Math.max(0, -place.latitude - 37.9) * 4;
    const ocean = place.latitude < -38.4;
    const week = WEEK[index];
    const local: ForecastDay = {
        ...week,
        tempMaxC: Math.round((week.tempMaxC - away) * 10) / 10,
        windMaxKmh: Math.round(week.windMaxKmh + away * 2),
        windGustKmh: week.windGustKmh === null ? null : Math.round(week.windGustKmh + away * 3),
    };
    const marine: BeachMarine | null = place.name === 'Half Moon Bay' ? null : {
        waveHeightM: ocean ? 1.4 : 0.3, swellHeightM: ocean ? 1.2 : 0.1, swellDirectionDeg: 218, wavePeriodS: ocean ? 12 : 3, seaTempC: ocean ? 17.2 : 19.4,
    };
    return {
        status: 'ok',
        date: base.date,
        live,
        fetchedAt: new Date().toISOString(),
        now: live ? {
            at: `${day(0)}T${clock()}`, tempC: local.tempMaxC - 2, windKmh: Math.max(6, local.windMaxKmh - 5), windGustKmh: local.windGustKmh,
            windDirectionDeg: local.windDirectionDeg, uvIndex: 5, weatherCode: local.weatherCode,
        } : null,
        day: local,
        rainBeforeMm: RAIN_BEFORE[index],
        marineStatus: marine ? 'ok' : 'no_data',
        marine,
    };
};

const outlookOf = (place: Place, index: number): BeachOutlook => {
    const conditions = conditionsAt(place, index);
    const local = conditions.day ?? WEEK[index];
    const wind = { kmh: conditions.now?.windKmh ?? local.windMaxKmh, from: conditions.now?.windDirectionDeg ?? local.windDirectionDeg ?? 0 };
    const off = Math.abs(((COMPASS.indexOf(place.facingDirection) * 45 - wind.from + 540) % 360) - 180);
    const shelter: WindShelter = off >= 112 ? 'sheltered' : off <= 67 ? 'exposed' : 'cross_shore';
    const reasons: BeachVerdictReason[] = [
        ...(local.rainChancePct >= 60 ? ['rain' as const] : []),
        ...(conditions.marine && (conditions.marine.waveHeightM ?? 0) >= 1 ? ['rough_water' as const] : []),
        ...(shelter === 'exposed' ? ['exposed' as const] : []),
        ...(local.tempMaxC < 25 ? ['too_cool' as const] : local.tempMaxC > 34 ? ['too_hot' as const] : []),
    ];
    const against = reasons.length + (reasons.includes('rain') ? 1 : 0);
    const busy = { hidden_gem: 0, local_favourite: 1, popular_hub: 2 }[place.popularityTier] - (local.rainChancePct >= 60 ? 1 : 0);
    const crowd = CROWDS[Math.max(0, busy)];
    return {
        shelter,
        shelterScore: Math.round(((1 - Math.cos((off * Math.PI) / 180)) / 2) * 1000) / 1000,
        verdict: { level: against === 0 ? 'great' : against === 1 ? 'good' : against === 2 ? 'fair' : 'poor', reasons },
        waterQuality: RAIN_BEFORE[index] > 2 ? 'post_rain_caution' : 'dry_check_epa',
        conditions,
        crowd,
        quietWindow: crowd === 'quiet' ? { anyTime: true, beforeHour: null, afterHour: null } : { anyTime: false, beforeHour: crowd === 'busy' ? 9 : 10, afterHour: crowd === 'busy' ? 17 : 16 },
        epaUrl: place.customLink?.includes('epa.vic.gov.au') ? place.customLink : EPA_MAP_URL,
        mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place.name} ${place.region || 'VIC'}`)}`,
    };
};

const SHELTERS: ReadonlyArray<WindShelter | null> = ['sheltered', 'calm', 'cross_shore', null, 'exposed'];
const VERDICTS = ['great', 'good', 'fair', 'poor'];
const byOutlook = (a: BeachOutlook, b: BeachOutlook): number =>
    SHELTERS.indexOf(a.shelter) - SHELTERS.indexOf(b.shelter)
    || VERDICTS.indexOf(a.verdict?.level ?? 'fair') - VERDICTS.indexOf(b.verdict?.level ?? 'fair')
    || b.shelterScore - a.shelterScore
    || CROWDS.indexOf(a.crowd) - CROWDS.indexOf(b.crowd);

const rankingFor = (assessment: BeachDayAssessment, index: number): BeachRanking => ({
    assessment,
    beaches: beaches.map((beach) => ({ beach, ...outlookOf(beach, index) })).sort(byOutlook),
});

const assess = (): BeachDayAssessment[] => {
    const reasons: BeachDayAssessment['reasons'][] = [['too_cool', 'rain'], ['too_cool', 'wind'], ['too_hot', 'wind'], [], [], ['too_cool', 'rain', 'wind'], ['too_cool', 'rain', 'wind']];
    return WEEK.map((d, i) => ({
        day: d,
        matches: reasons[i].length === 0,
        reasons: reasons[i],
        rainBeforeMm: RAIN_BEFORE[i],
        waterQuality: RAIN_BEFORE[i] > 2 ? 'post_rain_caution' : 'dry_check_epa',
    }));
};

const status = (matched: boolean, dayOffset: number | null, details: Omit<SpellCastDetails, 'matched'>): SpellStatus => ({
    matched,
    available: true,
    day: dayOffset === null ? null : day(dayOffset),
    details: { matched, ...details },
    cooldownUntil: null,
});

let rules: SpellRule[] = [
    {
        id: 'r-beach', enabled: true, name: 'Next Good Beach Day', triggerType: 'beach_day', actionType: 'banner', cooldownHours: 24,
        config: { minTempC: 25, maxTempC: 34, maxRainChancePct: 20, maxWindKmh: 25, days: 'any', withinDays: 6, postRainMm: 2, taskTitle: 'Pack for the beach' },
        lastTriggeredAt: hoursFromNow(-3), createdBy: author, createdAt: hoursFromNow(-400),
        status: status(true, 3, { tempMaxC: 29, tempMinC: 17, rainChancePct: 5, rainMm: 0, windKmh: 18, windGustKmh: 31, windDirectionDeg: 45, waterQuality: 'dry_check_epa', beach: { name: 'Mordialloc Beach', shelter: 'sheltered', crowd: 'moderate' } }),
    },
    {
        id: 'r-rain', enabled: true, name: 'Rain & Laundry Alert', triggerType: 'rain', actionType: 'banner_and_task', cooldownHours: 12,
        config: { thresholdPct: 60, withinDays: 1, taskTitle: 'Bring the washing in before the rain' },
        lastTriggeredAt: hoursFromNow(-6), createdBy: { name: 'Mel', initial: 'M' }, createdAt: hoursFromNow(-390),
        status: { ...status(true, 0, { rainChancePct: 65, rainMm: 4.2, tempMaxC: 22, tempMinC: 13, windKmh: 24, windDirectionDeg: 200, threshold: 60 }), cooldownUntil: hoursFromNow(6) },
    },
    {
        id: 'r-heat', enabled: true, name: 'Hot Day Reminder', triggerType: 'heat', actionType: 'banner_and_task', cooldownHours: 24,
        config: { thresholdC: 32, withinDays: 2, taskTitle: 'Hot day ahead: water the garden and check on the pets' },
        lastTriggeredAt: null, createdBy: author, createdAt: hoursFromNow(-380),
        status: status(true, 2, { tempMaxC: 36, tempMinC: 21, rainChancePct: 10, rainMm: 0, windKmh: 33, windDirectionDeg: 340, threshold: 32 }),
    },
    {
        id: 'r-pantry', enabled: true, name: 'Use-It-Up Pantry Nudge', triggerType: 'pantry_expiring', actionType: 'banner_and_task', cooldownHours: 24,
        config: { withinDays: 3, taskTitle: 'Use it up' },
        lastTriggeredAt: hoursFromNow(-20), createdBy: author, createdAt: hoursFromNow(-370),
        status: status(true, null, { itemCount: 3, items: [{ name: 'Baby spinach', expiresOn: day(1) }, { name: 'Greek yoghurt', expiresOn: day(2) }, { name: 'Chicken thighs', expiresOn: day(2) }], threshold: 3 }),
    },
];

let banners: SpellBanner[] = [
    {
        id: 'c-beach', ruleId: 'r-beach', ruleName: 'Next Good Beach Day', triggerType: 'beach_day', day: day(3),
        details: rules[0].status!.details, isTest: false, showBanner: true, taskId: null, castAt: hoursFromNow(-3), expiresAt: hoursFromNow(80),
    },
];

const overview = (): BeachDayOverview => {
    const days = assess();
    const next = days.find((d) => d.matches) ?? null;
    const nextIndex = next ? days.indexOf(next) : -1;
    const beachRule = rules.find((r) => r.triggerType === 'beach_day');
    const c = beachRule?.config ?? {};
    return {
        forecastStatus: 'ok',
        criteria: {
            minTempC: c.minTempC ?? 25, maxTempC: c.maxTempC ?? 34, maxRainChancePct: c.maxRainChancePct ?? 20,
            maxWindKmh: c.maxWindKmh ?? 25, days: c.days ?? 'any', withinDays: c.withinDays ?? 6, postRainMm: c.postRainMm ?? 2,
        },
        ruleId: beachRule?.id ?? null,
        todayIsOver: new Date().getHours() >= 17,
        nextDay: next,
        days,
        today: rankingFor(days[0], 0),
        next: next ? rankingFor(next, nextIndex) : null,
        conditionsFetchedAt: new Date().toISOString(),
        epaMapUrl: EPA_MAP_URL,
    };
};

const IDEAS: readonly BeachIdea[] = [
    { name: 'Williamstown Beach', region: 'Williamstown', latitude: -37.8679, longitude: 144.8933, facingDirection: 'SW', popularityTier: 'local_favourite', vibeNotes: 'grassy foreshore, calm bay water, historic seaside', whyItFits: '', reasonKey: 'sheltered' },
    { name: 'Frankston Beach', region: 'Frankston', latitude: -38.1491, longitude: 145.1144, facingDirection: 'W', popularityTier: 'popular_hub', vibeNotes: 'long sandy beach, pier, waterfront cafes, calm water', whyItFits: '', reasonKey: 'sheltered' },
    { name: 'Brighton Beach', region: 'Brighton', latitude: -37.9291, longitude: 144.9898, facingDirection: 'W', popularityTier: 'popular_hub', vibeNotes: 'bathing boxes, long sandy stretch, city skyline views', whyItFits: '', reasonKey: 'local_classic' },
    { name: 'Rosebud Beach', region: 'Rosebud', latitude: -38.3544, longitude: 144.9028, facingDirection: 'N', popularityTier: 'popular_hub', vibeNotes: 'shallow calm water, foreshore, family friendly', whyItFits: '', reasonKey: 'similar_vibe' },
];

/** Circe's own list, for the day shown on the Beaches page or asked for in the chat. */
export const demoSuggestions = (date?: string): BeachSuggestionsResult => {
    const index = Math.max(0, WEEK.findIndex((entry) => entry.date === date));
    return {
        date: day(index),
        source: 'built_in',
        aiStatus: 'not_configured',
        model: null,
        suggestions: IDEAS
            .filter((idea) => !beaches.some((beach) => beach.name === idea.name))
            .map((idea) => ({ ...idea, outlook: outlookOf(idea, index) }))
            .sort((a, b) => byOutlook(a.outlook, b.outlook)),
    };
};

// ── Find Beach ───────────────────────────────────────────────────────────────

const found = (name: string, region: string, latitude: number, longitude: number, facingDirection: CompassPoint | null = null, popularityTier: BeachPopularityTier | null = null): BeachLookupMatch =>
    ({ name, region, latitude, longitude, label: `${name}, ${region}, Victoria, Australia`, exact: true, facingDirection, popularityTier });

const MAP: readonly BeachLookupMatch[] = [
    found('Half Moon Bay', 'Black Rock', -37.9688, 145.0108, 'W', 'local_favourite'),
    found('Half Moon Bay', 'Shoreham', -38.4416, 145.0407),
    found('Sunnyside North Beach', 'Mount Eliza', -38.19614, 145.06625),
    found('St Kilda Beach', 'St Kilda', -37.8681, 144.9742, 'W', 'popular_hub'),
    ...IDEAS.map((idea) => found(idea.name, idea.region, idea.latitude, idea.longitude, idea.facingDirection, idea.popularityTier)),
];

/** POST /api/circe/beaches/lookup over a map of a few places. */
export const demoLookup = (name: string): BeachLookupResult => {
    const plain = (text: string) => text.toLowerCase().replace(/\bbeach\b/g, '').trim();
    const matches = plain(name) ? MAP.filter((match) => plain(match.name).startsWith(plain(name))) : [];
    return { matches, source: matches.length > 0 ? 'openstreetmap' : null };
};

export const demoBeaches = (): readonly FavouriteBeach[] => beaches;

/** The demo week and its beach day, for the Morning Briefing (demo/briefing.ts). */
export const demoForecast = forecast;
export const demoBeachOverview = overview;

export const addDemoBeach = (input: Json): FavouriteBeach => {
    const beach: FavouriteBeach = {
        id: uid(), name: String(input.name ?? ''), region: (input.region as string | null) ?? null,
        facingDirection: (input.facingDirection as CompassPoint) ?? 'S', vibeNotes: (input.vibeNotes as string | null) ?? null,
        popularityTier: (input.popularityTier as BeachPopularityTier) ?? 'local_favourite',
        epaSiteSlug: (input.epaSiteSlug as string | null) ?? null, customLink: (input.customLink as string | null) ?? null,
        latitude: (input.latitude as number | null) ?? null, longitude: (input.longitude as number | null) ?? null,
        createdBy: author, createdAt: new Date().toISOString(),
    };
    beaches = [...beaches, beach];
    return beach;
};

export const removeDemoBeach = (id: string): void => { beaches = beaches.filter((beach) => beach.id !== id); };

export function demoSpells(method: string, path: string, body: Json): unknown {
    const seg = path.split('/').filter(Boolean); // api, spells, ...
    const [, , part, id, action] = seg;

    if (part === 'forecast' && method === 'GET') return ok(forecast());
    if (part === 'beach-day' && method === 'GET') return ok(overview());

    if (part === 'rules') {
        if (!id && method === 'GET') return ok(rules);
        if (!id && method === 'POST') {
            const rule: SpellRule = {
                id: uid(), enabled: true, name: String(body.name ?? 'Spell'), triggerType: body.triggerType as SpellRule['triggerType'],
                actionType: (body.actionType as SpellRule['actionType']) ?? 'banner', cooldownHours: 24,
                config: (body.config as SpellRule['config']) ?? {}, lastTriggeredAt: null, createdBy: author, createdAt: new Date().toISOString(),
                status: { matched: false, available: true, day: day(0), details: { matched: false, rainChancePct: 65, tempMaxC: 22, tempMinC: 13, windKmh: 24, windDirectionDeg: 200 }, cooldownUntil: null },
            };
            rules = [...rules, rule];
            return ok(rule);
        }
        const rule = rules.find((r) => r.id === id);
        if (!rule) return ok(null);
        if (action === 'test' && method === 'POST') {
            const banner: SpellBanner = {
                id: uid(), ruleId: rule.id, ruleName: rule.name, triggerType: rule.triggerType, day: rule.status?.day ?? null,
                details: rule.status?.details ?? { matched: false }, isTest: true, showBanner: true, taskId: null,
                castAt: new Date().toISOString(), expiresAt: hoursFromNow(1 / 6),
            };
            banners = [banner, ...banners.filter((b) => !(b.isTest && b.ruleId === rule.id))];
            return ok({ matched: rule.status?.matched ?? false, banner, taskTitle: rule.actionType === 'banner' ? null : rule.config.taskTitle ?? null, cooldownUntil: rule.status?.cooldownUntil ?? null });
        }
        if (method === 'PUT') {
            const updated: SpellRule = {
                ...rule,
                ...(body as Partial<SpellRule>),
                config: { ...rule.config, ...(body.config as SpellRule['config'] | undefined) },
            };
            rules = rules.map((r) => (r.id === id ? updated : r));
            return ok(updated);
        }
        if (method === 'DELETE') {
            rules = rules.filter((r) => r.id !== id);
            banners = banners.filter((b) => b.ruleId !== id);
            return ok({ id });
        }
    }

    if (part === 'banners') {
        if (!id && method === 'GET') return ok(banners.filter((b) => new Date(b.expiresAt).getTime() > Date.now()));
        if (action === 'dismiss') {
            banners = banners.filter((b) => b.id !== id);
            return ok({ id });
        }
    }

    if (part === 'beaches') {
        if (id === 'suggest') return ok(demoSuggestions(body.date as string | undefined));
        if (!id && method === 'GET') return ok(beaches);
        if (!id && method === 'POST') return ok(addDemoBeach(body));
        if (id && method === 'PUT') {
            beaches = beaches.map((b) => (b.id === id ? { ...b, ...(body as Partial<FavouriteBeach>) } : b));
            return ok(beaches.find((b) => b.id === id));
        }
        if (id && method === 'DELETE') {
            removeDemoBeach(id);
            return ok({ id });
        }
    }
    return undefined;
}
