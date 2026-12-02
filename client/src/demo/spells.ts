// The static demo's Circe Spells (mirrors server/src/routes/spells.ts): four
// starter spells, a Next Good Beach Day three days out under a light
// north-easterly, four Favourite Beaches ranked for it, a beach banner on the
// Kiosk, and Circe's own list for "Suggest Similar Beaches". No forecast is
// fetched and nothing is evaluated: the answers are a fixed, believable week.
import type {
    BeachDayAssessment,
    BeachDayOverview,
    BeachSuggestionsResult,
    CompassPoint,
    CrowdLevel,
    FavouriteBeach,
    ForecastDay,
    RankedBeach,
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
    { id: 'b-mordi', name: 'Mordialloc Beach', region: 'Mordialloc', facingDirection: 'SW', vibeNotes: 'creek mouth, pier, fish and chips, calm bay water', popularityTier: 'local_favourite', epaSiteSlug: 'Mordialloc', customLink: null, createdBy: author, createdAt: hoursFromNow(-400) },
    { id: 'b-halfmoon', name: 'Half Moon Bay', region: 'Black Rock', facingDirection: 'W', vibeNotes: 'quiet, rocky shoreline, calm bay water, snorkelling', popularityTier: 'hidden_gem', epaSiteSlug: 'Black Rock', customLink: null, createdBy: { name: 'Mel', initial: 'M' }, createdAt: hoursFromNow(-380) },
    { id: 'b-mills', name: 'Mills Beach', region: 'Mornington', facingDirection: 'NW', vibeNotes: 'bathing boxes, shallow water for the kids', popularityTier: 'local_favourite', epaSiteSlug: null, customLink: null, createdBy: author, createdAt: hoursFromNow(-300) },
    { id: 'b-stkilda', name: 'St Kilda Beach', region: 'St Kilda', facingDirection: 'W', vibeNotes: 'pier, cafes, lively', popularityTier: 'popular_hub', epaSiteSlug: 'St Kilda', customLink: null, createdBy: { name: 'Mel', initial: 'M' }, createdAt: hoursFromNow(-200) },
];

// How each beach sits on the good day (wind from the north-east, 18 km/h, 29°).
const RANKING: Record<string, { shelter: WindShelter; score: number; crowd: CrowdLevel; before: number | null; after: number | null }> = {
    'b-mordi': { shelter: 'sheltered', score: 1, crowd: 'moderate', before: 10, after: 16 },
    'b-halfmoon': { shelter: 'sheltered', score: 0.854, crowd: 'quiet', before: null, after: null },
    'b-stkilda': { shelter: 'sheltered', score: 0.854, crowd: 'busy', before: 9, after: 17 },
    'b-mills': { shelter: 'cross_shore', score: 0.5, crowd: 'moderate', before: 10, after: 16 },
};

const EPA_MAP_URL = 'https://www.epa.vic.gov.au/check-air-and-water-quality?tab=map';

const rank = (list: FavouriteBeach[]): RankedBeach[] => list
    .map((beach) => {
        const r = RANKING[beach.id] ?? { shelter: 'cross_shore' as WindShelter, score: 0.5, crowd: 'moderate' as CrowdLevel, before: 10, after: 16 };
        return {
            beach,
            shelter: r.shelter,
            shelterScore: r.score,
            crowd: r.crowd,
            quietWindow: { anyTime: r.before === null, beforeHour: r.before, afterHour: r.after },
            epaUrl: beach.customLink?.includes('epa.vic.gov.au') ? beach.customLink : EPA_MAP_URL,
            mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${beach.name} ${beach.region || 'VIC'}`)}`,
        };
    })
    .sort((a, b) => b.shelterScore - a.shelterScore || ['quiet', 'moderate', 'busy', 'packed'].indexOf(a.crowd) - ['quiet', 'moderate', 'busy', 'packed'].indexOf(b.crowd));

const assess = (): BeachDayAssessment[] => {
    const reasons: BeachDayAssessment['reasons'][] = [['too_cool', 'rain'], ['too_cool', 'wind'], ['too_hot', 'wind'], [], [], ['too_cool', 'rain', 'wind'], ['too_cool', 'rain', 'wind']];
    const rainBefore = [0.6, 4.8, 4.4, 0.2, 0, 0, 3.1];
    return WEEK.map((d, i) => ({
        day: d,
        matches: reasons[i].length === 0,
        reasons: reasons[i],
        rainBeforeMm: rainBefore[i],
        waterQuality: rainBefore[i] > 2 ? 'post_rain_caution' : 'dry_check_epa',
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
    const beachRule = rules.find((r) => r.triggerType === 'beach_day');
    const c = beachRule?.config ?? {};
    return {
        forecastStatus: 'ok',
        criteria: {
            minTempC: c.minTempC ?? 25, maxTempC: c.maxTempC ?? 34, maxRainChancePct: c.maxRainChancePct ?? 20,
            maxWindKmh: c.maxWindKmh ?? 25, days: c.days ?? 'any', withinDays: c.withinDays ?? 6, postRainMm: c.postRainMm ?? 2,
        },
        ruleId: beachRule?.id ?? null,
        nextDay: next,
        rankedFor: next ?? days[0],
        days,
        beaches: rank(beaches),
        epaMapUrl: EPA_MAP_URL,
    };
};

const SUGGESTIONS: BeachSuggestionsResult = {
    source: 'built_in',
    aiStatus: 'not_configured',
    model: null,
    suggestions: [
        { name: 'Brighton Beach', region: 'Brighton', facingDirection: 'W' as CompassPoint, popularityTier: 'popular_hub', vibeNotes: 'bathing boxes, long sandy stretch, city skyline views', reason: '', reasonKey: 'sheltered', shelter: 'sheltered' },
        { name: 'Frankston Beach', region: 'Frankston', facingDirection: 'W' as CompassPoint, popularityTier: 'popular_hub', vibeNotes: 'long sandy beach, pier, waterfront cafes, calm water', reason: '', reasonKey: 'sheltered', shelter: 'sheltered' },
        { name: 'Williamstown Beach', region: 'Williamstown', facingDirection: 'SW' as CompassPoint, popularityTier: 'local_favourite', vibeNotes: 'grassy foreshore, calm bay water, historic seaside', reason: '', reasonKey: 'sheltered', shelter: 'sheltered' },
    ],
};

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
        if (id === 'suggest') return ok(SUGGESTIONS);
        if (!id && method === 'GET') return ok(beaches);
        if (!id && method === 'POST') {
            const beach: FavouriteBeach = {
                id: uid(), name: String(body.name ?? ''), region: (body.region as string | null) ?? null,
                facingDirection: (body.facingDirection as CompassPoint) ?? 'S', vibeNotes: (body.vibeNotes as string | null) ?? null,
                popularityTier: (body.popularityTier as FavouriteBeach['popularityTier']) ?? 'local_favourite',
                epaSiteSlug: (body.epaSiteSlug as string | null) ?? null, customLink: (body.customLink as string | null) ?? null,
                createdBy: author, createdAt: new Date().toISOString(),
            };
            beaches = [...beaches, beach];
            return ok(beach);
        }
        if (id && method === 'PUT') {
            beaches = beaches.map((b) => (b.id === id ? { ...b, ...(body as Partial<FavouriteBeach>) } : b));
            return ok(beaches.find((b) => b.id === id));
        }
        if (id && method === 'DELETE') {
            beaches = beaches.filter((b) => b.id !== id);
            return ok({ id });
        }
    }
    return undefined;
}
