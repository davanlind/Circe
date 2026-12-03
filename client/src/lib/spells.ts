import type {
    BeachCriteria,
    BeachLookupResult,
    BeachPopularityTier,
    BeachVerdictLevel,
    CompassPoint,
    HouseholdUnits,
    SpellActionType,
    SpellCastDetails,
    SpellConfig,
    SpellTriggerType,
    WindShelter,
} from '@openfamily/shared';
import type { TFunction } from 'i18next';
import { formatNumber, intlLocale } from '../i18n/format';
import { api } from './api';
import { formatSpeed, formatTemperature } from './units';

export type {
    BeachCriteria,
    BeachDayAssessment,
    BeachDayOverview,
    BeachLookupMatch,
    BeachLookupResult,
    BeachMissReason,
    BeachOutlook,
    BeachPopularityTier,
    BeachRanking,
    BeachSuggestion,
    BeachSuggestionsResult,
    CompassPoint,
    CrowdLevel,
    FavouriteBeach,
    FavouriteBeachInput,
    ForecastDay,
    QuietWindow,
    RankedBeach,
    SpellActionType,
    SpellBanner,
    SpellCastDetails,
    SpellConfig,
    SpellRule,
    SpellRuleInput,
    SpellTestResult,
    SpellTriggerType,
    WaterQualityStatus,
    WindShelter,
} from '@openfamily/shared';

/**
 * Circe Spells on the client: the starter presets, the slider ranges (the
 * server keeps °C and km/h, the sliders and labels speak the household's
 * units) and the words of a cast spell, shared by the Kiosk banner and the
 * Spells page.
 */

export const COMPASS_POINTS: readonly CompassPoint[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const BEACH_TIERS: readonly BeachPopularityTier[] = ['hidden_gem', 'local_favourite', 'popular_hub'];
export const SPELL_ACTIONS: readonly SpellActionType[] = ['banner', 'banner_and_task', 'task'];
export const COOLDOWN_CHOICES = [0, 6, 12, 24, 48, 72, 168];

/** The nearest compass point to a bearing (where the wind comes from). */
export const compassPointOf = (degrees: number): CompassPoint =>
    COMPASS_POINTS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];

// ── Starter spells ───────────────────────────────────────────────────────────

export interface StarterSpell {
    id: 'beach' | 'rain' | 'heat' | 'pantry';
    triggerType: SpellTriggerType;
    actionType: SpellActionType;
    config: SpellConfig;
    /** i18n keys under spells:starters.<id> give the name, the blurb and the to-do title. */
}

export const STARTER_SPELLS: readonly StarterSpell[] = [
    {
        id: 'beach',
        triggerType: 'beach_day',
        actionType: 'banner',
        config: { minTempC: 25, maxTempC: 34, maxRainChancePct: 20, maxWindKmh: 25, days: 'any', withinDays: 6, postRainMm: 2 },
    },
    { id: 'rain', triggerType: 'rain', actionType: 'banner_and_task', config: { thresholdPct: 60, withinDays: 1 } },
    { id: 'heat', triggerType: 'heat', actionType: 'banner_and_task', config: { thresholdC: 32, withinDays: 1 } },
    { id: 'pantry', triggerType: 'pantry_expiring', actionType: 'banner_and_task', config: { withinDays: 3 } },
];

// ── Sliders (canonical units: °C, km/h, %, days) ────────────────────────────

export interface SliderSpec {
    field: keyof SpellConfig;
    min: number;
    max: number;
    step: number;
    kind: 'temperature' | 'speed' | 'percent' | 'days' | 'mm';
}

const WITHIN: SliderSpec = { field: 'withinDays', min: 0, max: 6, step: 1, kind: 'days' };

export const SLIDERS: Record<SpellTriggerType, SliderSpec[]> = {
    rain: [{ field: 'thresholdPct', min: 10, max: 100, step: 5, kind: 'percent' }, WITHIN],
    heat: [{ field: 'thresholdC', min: 20, max: 45, step: 1, kind: 'temperature' }, WITHIN],
    cold: [{ field: 'thresholdC', min: -10, max: 15, step: 1, kind: 'temperature' }, WITHIN],
    wind: [{ field: 'thresholdKmh', min: 20, max: 100, step: 5, kind: 'speed' }, WITHIN],
    pantry_expiring: [{ field: 'withinDays', min: 0, max: 14, step: 1, kind: 'days' }],
    beach_day: [
        { field: 'minTempC', min: 15, max: 40, step: 1, kind: 'temperature' },
        { field: 'maxTempC', min: 20, max: 45, step: 1, kind: 'temperature' },
        { field: 'maxRainChancePct', min: 0, max: 60, step: 5, kind: 'percent' },
        { field: 'maxWindKmh', min: 10, max: 60, step: 5, kind: 'speed' },
        WITHIN,
        { field: 'postRainMm', min: 0, max: 10, step: 0.5, kind: 'mm' },
    ],
};

const KMH_PER_KNOT = 1.852;

/** A wind speed in km/h, in the household's speed unit. */
export const formatWind = (kmh: number, units?: HouseholdUnits): string =>
    formatSpeed(kmh / KMH_PER_KNOT, units) ?? `${Math.round(kmh)} km/h`;

// ── Words ────────────────────────────────────────────────────────────────────

const localDay = (date: Date): string =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** "today", "tomorrow", "on Saturday" or "on Sat 13 Dec". */
export const whenOf = (day: string | null, t: TFunction, now: Date = new Date()): string => {
    if (!day) return '';
    const today = localDay(now);
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    if (day === today) return t('spells:when.today');
    if (day === localDay(tomorrow)) return t('spells:when.tomorrow');
    const date = new Date(`${day}T12:00:00`);
    const inAWeek = (date.getTime() - now.getTime()) / 86_400_000 < 6.5;
    const label = new Intl.DateTimeFormat(intlLocale(), inAWeek ? { weekday: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' }).format(date);
    return t('spells:when.on', { day: label });
};

/** "Today", "Tomorrow", "In 3 days", in the reader's language. */
export const relativeDay = (day: string, now: Date = new Date()): string => {
    const days = Math.round((new Date(`${day}T12:00:00`).getTime() - new Date(`${localDay(now)}T12:00:00`).getTime()) / 86_400_000);
    const text = new Intl.RelativeTimeFormat(intlLocale(), { numeric: 'auto' }).format(days, 'day');
    return text.charAt(0).toLocaleUpperCase() + text.slice(1);
};

/** "Saturday 6 December" for a heading. */
export const longDay = (day: string): string =>
    new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day}T12:00:00`));

export const windWords = (details: Pick<SpellCastDetails, 'windKmh' | 'windDirectionDeg'>, t: TFunction, units?: HouseholdUnits): string => {
    if (details.windKmh === undefined) return '';
    const speed = formatWind(details.windKmh, units);
    return details.windDirectionDeg === null || details.windDirectionDeg === undefined
        ? speed
        : t('spells:windFrom', { speed, from: t(`spells:compass.${compassPointOf(details.windDirectionDeg)}`) });
};

/**
 * What a cast spell says, in one line: "70% chance of rain tomorrow · 6 mm",
 * "Up to 36° on Thursday", "Saturday looks good for the beach: 29°, 5% rain…".
 */
export const spellMessage = (
    trigger: SpellTriggerType,
    day: string | null,
    details: SpellCastDetails,
    t: TFunction,
    units?: HouseholdUnits,
): string => {
    if (details.unavailable) return t(trigger === 'pantry_expiring' ? 'spells:message.pantryUnavailable' : 'spells:message.unavailable');
    const when = whenOf(day, t);
    const temp = (celsius: number | undefined) => (celsius === undefined ? '' : formatTemperature(celsius, units));
    switch (trigger) {
        case 'rain': {
            const base = t('spells:message.rain', { chance: details.rainChancePct ?? 0, when });
            return details.rainMm ? `${base} · ${formatNumber(details.rainMm)} mm` : base;
        }
        case 'heat':
            return t('spells:message.heat', { temp: temp(details.tempMaxC), when });
        case 'cold':
            return t('spells:message.cold', { temp: temp(details.tempMinC), when });
        case 'wind':
            return t('spells:message.wind', { wind: windWords(details, t, units), when });
        case 'pantry_expiring': {
            const count = details.itemCount ?? 0;
            if (count === 0) return t('spells:message.pantryNone', { count: details.threshold ?? 3 });
            const names = (details.items ?? []).slice(0, 4).map((item) => item.name).join(', ');
            return t('spells:message.pantry', { count, names });
        }
        default: {
            const facts = t('spells:message.beachFacts', {
                temp: temp(details.tempMaxC),
                chance: details.rainChancePct ?? 0,
                wind: windWords(details, t, units),
            });
            const lead = details.matched ? t('spells:message.beach', { when }) : t('spells:message.beachNearest', { when });
            const best = details.beach ? ` · ${t('spells:message.bestBeach', { beach: details.beach.name })}` : '';
            return `${lead} ${facts}${best}`;
        }
    }
};

/** The beach criteria of a config, completed with the starter's defaults. */
export const criteriaOf = (config: SpellConfig): BeachCriteria => {
    const base = STARTER_SPELLS[0].config;
    return {
        minTempC: config.minTempC ?? base.minTempC!,
        maxTempC: config.maxTempC ?? base.maxTempC!,
        maxRainChancePct: config.maxRainChancePct ?? base.maxRainChancePct!,
        maxWindKmh: config.maxWindKmh ?? base.maxWindKmh!,
        days: config.days ?? 'any',
        withinDays: config.withinDays ?? 6,
        postRainMm: config.postRainMm ?? 2,
    };
};

// ── Beaches ──────────────────────────────────────────────────────────────────

/**
 * Where a beach is, from OpenStreetMap through the server. Only ever called by
 * a button: OpenStreetMap's public server is not for search as you type.
 */
export const lookupBeach = async (name: string, region: string | null): Promise<BeachLookupResult> =>
    (await api.post<{ success: boolean; data: BeachLookupResult }>('/api/circe/beaches/lookup', { name: name.trim(), region: region?.trim() || null })).data;

/** Both numbers on the globe, or neither of them. */
export const isWholeLocation = (latitude: number | null, longitude: number | null): boolean =>
    (latitude === null && longitude === null)
    || (latitude !== null && longitude !== null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180);

/** The pin on OpenStreetMap, to check that a beach was found where it is. */
export const pinUrl = (latitude: number, longitude: number): string =>
    `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=15/${latitude}/${longitude}`;

export const VERDICT_TONE: Record<BeachVerdictLevel, string> = {
    great: 'border-hearth/60 bg-hearth/15 text-hearth',
    good: 'border-success/40 bg-success/10 text-success',
    fair: 'border-warning/40 bg-warning/10 text-warning',
    poor: 'border-danger/40 bg-danger/10 text-danger',
};

export const SHELTER_TONE: Record<WindShelter, string> = {
    sheltered: 'border-success/40 bg-success/10 text-success',
    calm: 'border-success/40 bg-success/10 text-success',
    cross_shore: 'border-warning/40 bg-warning/10 text-warning',
    exposed: 'border-danger/40 bg-danger/10 text-danger',
};
