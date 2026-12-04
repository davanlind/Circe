import cron from 'node-cron';
import type {
    BeachCriteria,
    BeachDayAssessment,
    BeachDayOverview,
    BeachDayPreference,
    BeachPopularityTier,
    BeachRanking,
    CompassPoint,
    FavouriteBeach,
    FavouriteBeachInput,
    ForecastDay,
    SpellActionType,
    SpellAuthor,
    SpellBanner,
    SpellCastDetails,
    SpellConfig,
    SpellForecast,
    SpellRule,
    SpellStatus,
    SpellTestResult,
    SpellTriggerType,
} from '@openfamily/shared';
import { query, withTransaction, type QueryFn } from '../db';
import { broadcast } from './broadcaster';
import logger from './logger';
import { addDays, dayInZone, familyTimeZone, instantInZone, serverTimeZone } from './timeZone';
import { parseFlightSettings } from './flightTracker';
import { fetchForecast } from './weather';
import { fetchBeachConditions, pointsOf, type BeachLocals } from './beachConditions';
import {
    BEACH_CRITERIA_DEFAULTS,
    BEACH_DAY_PREFERENCES,
    COMPASS_POINTS,
    EPA_MAP_URL,
    POPULARITY_TIERS,
    assessBeachDays,
    daysStillToCome,
    isPastBeachCutoff,
    rankBeaches,
    type OutlookDay,
} from './beachDay';

// Circe Spells: the household's small automations. A rule watches the
// forecast at home (rain, heat, a cold snap, wind, the next good beach day) or
// the pantry (food about to expire) and, when its condition is met, casts a
// spell: a hearth-gold banner on the Kiosk, a household to-do, or both.
//
// Casting is careful never to repeat itself:
// - each occurrence (the rain of Thursday, the beach day of Saturday, today's
//   pantry nudge) is cast once per rule: spell_casts holds a unique
//   (rule_id, occurrence_key), claimed inside the transaction that adds the
//   to-do, so two overlapping runs cannot both add it;
// - after a cast the rule rests for its cooldown;
// - while a to-do from the rule is still open, a new cast links to it
//   instead of adding another.
// A banner the forecast no longer supports (the rain went away) is taken down.
//
// The scheduler casts every 30 minutes; saving a rule casts at once. "Test
// Rule Now" shows what the rule sees as a short-lived banner, never a to-do.

export const SPELL_TRIGGERS: readonly SpellTriggerType[] = ['rain', 'heat', 'cold', 'wind', 'pantry_expiring', 'beach_day'];
export const SPELL_ACTIONS: readonly SpellActionType[] = ['banner', 'task', 'banner_and_task'];
export const MAX_COOLDOWN_HOURS = 720;
export const TEST_BANNER_MINUTES = 10;
export const MAX_RULES = 30;
export const MAX_BEACHES = 40;
const MAX_NAME = 120;
const MAX_TASK_TITLE = 120;
const BANNERS_SHOWN = 6;
const HOUR_MS = 3_600_000;

type Limit = { min: number; max: number; integer?: boolean };
type NumericField = 'thresholdPct' | 'thresholdC' | 'thresholdKmh' | 'withinDays' | 'minTempC' | 'maxTempC' | 'maxRainChancePct' | 'maxWindKmh' | 'postRainMm';

const LIMITS: Record<NumericField, Limit> = {
    thresholdPct: { min: 5, max: 100, integer: true },
    thresholdC: { min: -30, max: 55 },
    thresholdKmh: { min: 5, max: 150, integer: true },
    withinDays: { min: 0, max: 6, integer: true },
    minTempC: { min: 5, max: 45 },
    maxTempC: { min: 5, max: 50 },
    maxRainChancePct: { min: 0, max: 100, integer: true },
    maxWindKmh: { min: 5, max: 100, integer: true },
    postRainMm: { min: 0, max: 50 },
};
/** The pantry can look further ahead than the 7-day forecast. */
const PANTRY_WITHIN: Limit = { min: 0, max: 14, integer: true };

export const SPELL_CONFIG_DEFAULTS: Readonly<Record<SpellTriggerType, Readonly<SpellConfig>>> = Object.freeze({
    rain: { thresholdPct: 60, withinDays: 1 },
    heat: { thresholdC: 32, withinDays: 1 },
    cold: { thresholdC: 3, withinDays: 1 },
    wind: { thresholdKmh: 45, withinDays: 1 },
    pantry_expiring: { withinDays: 3 },
    beach_day: { ...BEACH_CRITERIA_DEFAULTS },
});

export const COOLDOWN_DEFAULTS: Readonly<Record<SpellTriggerType, number>> = Object.freeze({
    rain: 12,
    heat: 24,
    cold: 24,
    wind: 12,
    pantry_expiring: 24,
    beach_day: 24,
});

/** The settings each trigger reads. */
const FIELDS: Record<SpellTriggerType, ReadonlyArray<NumericField | 'days'>> = {
    rain: ['thresholdPct', 'withinDays'],
    heat: ['thresholdC', 'withinDays'],
    cold: ['thresholdC', 'withinDays'],
    wind: ['thresholdKmh', 'withinDays'],
    pantry_expiring: ['withinDays'],
    beach_day: ['minTempC', 'maxTempC', 'maxRainChancePct', 'maxWindKmh', 'days', 'withinDays', 'postRainMm'],
};

/** The to-do a spell adds when the family gave it no title of its own (Australian English). */
const DEFAULT_TASK_TITLES: Record<SpellTriggerType, string> = {
    rain: 'Bring the washing in before the rain',
    heat: 'Hot day ahead: water the garden and check on the pets',
    cold: 'Cold snap: cover the plants and check the heater',
    wind: 'Windy day: tie down the outdoor furniture and bins',
    pantry_expiring: 'Use it up',
    beach_day: 'Pack for the beach',
};

const WEATHER_TRIGGERS: ReadonlySet<SpellTriggerType> = new Set(['rain', 'heat', 'cold', 'wind', 'beach_day']);

const asObject = (value: unknown): Record<string, unknown> | null =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const limitFor = (trigger: SpellTriggerType, field: NumericField): Limit =>
    (field === 'withinDays' && trigger === 'pantry_expiring' ? PANTRY_WITHIN : LIMITS[field]);

const fits = (value: unknown, limit: Limit): value is number =>
    typeof value === 'number'
    && Number.isFinite(value)
    && value >= limit.min
    && value <= limit.max
    && (!limit.integer || Number.isInteger(value));

const isTrigger = (value: unknown): value is SpellTriggerType => SPELL_TRIGGERS.includes(value as SpellTriggerType);
const isAction = (value: unknown): value is SpellActionType => SPELL_ACTIONS.includes(value as SpellActionType);
const isDayPreference = (value: unknown): value is BeachDayPreference => BEACH_DAY_PREFERENCES.includes(value as BeachDayPreference);

const clip = (value: string, max: number): string => value.replace(/\s+/g, ' ').trim().slice(0, max);

// ─── Settings ──────────────────────────────────────────────────────────────

/** A stored config, completed with the trigger's defaults field by field (never fails). */
export const parseSpellConfig = (trigger: SpellTriggerType, raw: unknown): SpellConfig => {
    const stored = asObject(raw) ?? {};
    const config: SpellConfig = { ...SPELL_CONFIG_DEFAULTS[trigger] };
    for (const field of FIELDS[trigger]) {
        const value = stored[field];
        if (field === 'days') {
            if (isDayPreference(value)) config.days = value;
        } else if (fits(value, limitFor(trigger, field))) {
            config[field] = value;
        }
    }
    if (trigger === 'beach_day' && (config.minTempC ?? 0) > (config.maxTempC ?? 0)) {
        config.minTempC = BEACH_CRITERIA_DEFAULTS.minTempC;
        config.maxTempC = BEACH_CRITERIA_DEFAULTS.maxTempC;
    }
    config.taskTitle = typeof stored.taskTitle === 'string' && stored.taskTitle.trim() ? clip(stored.taskTitle, MAX_TASK_TITLE) : null;
    return config;
};

export type SpellConfigResult = { ok: true; config: SpellConfig } | { ok: false; error: string };

/**
 * A config sent by the app, merged into `base` (the rule's current one, or the
 * defaults). Strict: a field the trigger does not read, or a value out of
 * range, is refused with its name and nothing is applied.
 */
export const validateSpellConfig = (trigger: SpellTriggerType, raw: unknown, base?: SpellConfig): SpellConfigResult => {
    const input = asObject(raw);
    if (!input) return { ok: false, error: 'invalid_config' };
    const config: SpellConfig = { ...(base ?? parseSpellConfig(trigger, null)) };
    for (const [key, value] of Object.entries(input)) {
        if (key === 'taskTitle') {
            if (value === null || value === '') config.taskTitle = null;
            else if (typeof value === 'string' && value.trim().length <= MAX_TASK_TITLE) config.taskTitle = clip(value, MAX_TASK_TITLE) || null;
            else return { ok: false, error: 'invalid_taskTitle' };
            continue;
        }
        if (!(FIELDS[trigger] as readonly string[]).includes(key)) return { ok: false, error: 'invalid_config' };
        if (key === 'days') {
            if (!isDayPreference(value)) return { ok: false, error: 'invalid_days' };
            config.days = value;
            continue;
        }
        const field = key as NumericField;
        if (!fits(value, limitFor(trigger, field))) return { ok: false, error: `invalid_${field}` };
        config[field] = field.endsWith('C') || field === 'postRainMm' ? Math.round(value * 10) / 10 : value;
    }
    if (trigger === 'beach_day' && (config.minTempC ?? 0) > (config.maxTempC ?? 0)) {
        return { ok: false, error: 'invalid_temperature_range' };
    }
    return { ok: true, config };
};

export interface RuleWrite {
    enabled: boolean;
    name: string;
    triggerType: SpellTriggerType;
    config: SpellConfig;
    actionType: SpellActionType;
    cooldownHours: number;
}

export type RuleInputResult = { ok: true; rule: RuleWrite } | { ok: false; error: string };

/** A new rule (current null) or a partial update of one, checked field by field. */
export const validateRuleInput = (body: unknown, current: RuleWrite | null): RuleInputResult => {
    const input = asObject(body);
    if (!input) return { ok: false, error: 'invalid_payload' };

    let triggerType = current?.triggerType;
    if ('triggerType' in input || !current) {
        if (!isTrigger(input.triggerType)) return { ok: false, error: 'invalid_triggerType' };
        triggerType = input.triggerType;
    }
    const trigger = triggerType as SpellTriggerType;
    const changedTrigger = !current || current.triggerType !== trigger;

    let name = current?.name ?? '';
    if ('name' in input || !current) {
        if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > MAX_NAME) {
            return { ok: false, error: 'invalid_name' };
        }
        name = clip(input.name, MAX_NAME);
    }

    let enabled = current?.enabled ?? true;
    if ('enabled' in input) {
        if (typeof input.enabled !== 'boolean') return { ok: false, error: 'invalid_enabled' };
        enabled = input.enabled;
    }

    let actionType: SpellActionType = current?.actionType ?? 'banner';
    if ('actionType' in input) {
        if (!isAction(input.actionType)) return { ok: false, error: 'invalid_actionType' };
        actionType = input.actionType;
    }

    let cooldownHours = changedTrigger && !current ? COOLDOWN_DEFAULTS[trigger] : current?.cooldownHours ?? COOLDOWN_DEFAULTS[trigger];
    if ('cooldownHours' in input) {
        if (!fits(input.cooldownHours, { min: 0, max: MAX_COOLDOWN_HOURS, integer: true })) return { ok: false, error: 'invalid_cooldownHours' };
        cooldownHours = input.cooldownHours;
    }

    // A rule moved to another trigger starts from that trigger's defaults.
    const base = !changedTrigger && current ? current.config : parseSpellConfig(trigger, { taskTitle: current?.config.taskTitle ?? null });
    let config = base;
    if ('config' in input) {
        const checked = validateSpellConfig(trigger, input.config, base);
        if (!checked.ok) return checked;
        config = checked.config;
    }

    return { ok: true, rule: { enabled, name, triggerType: trigger, config, actionType, cooldownHours } };
};

export const beachCriteriaOf = (config: SpellConfig): BeachCriteria => {
    const parsed = parseSpellConfig('beach_day', config);
    return {
        minTempC: parsed.minTempC ?? BEACH_CRITERIA_DEFAULTS.minTempC,
        maxTempC: parsed.maxTempC ?? BEACH_CRITERIA_DEFAULTS.maxTempC,
        maxRainChancePct: parsed.maxRainChancePct ?? BEACH_CRITERIA_DEFAULTS.maxRainChancePct,
        maxWindKmh: parsed.maxWindKmh ?? BEACH_CRITERIA_DEFAULTS.maxWindKmh,
        days: parsed.days ?? BEACH_CRITERIA_DEFAULTS.days,
        withinDays: parsed.withinDays ?? BEACH_CRITERIA_DEFAULTS.withinDays,
        postRainMm: parsed.postRainMm ?? BEACH_CRITERIA_DEFAULTS.postRainMm,
    };
};

// ─── Evaluation (pure) ─────────────────────────────────────────────────────

export interface PantryEntry {
    name: string;
    /** YYYY-MM-DD */
    expiresOn: string;
    /** Null when the pantry does not count it. */
    quantity: number | null;
}

export interface SpellContext {
    /** Today at home. */
    today: string;
    forecast: SpellForecast | null;
    pantry: PantryEntry[] | null;
    beaches: FavouriteBeach[];
    /** It is past 5 pm at home: today is no beach day to look forward to. */
    todayIsOver?: boolean;
    /** The conditions at the beaches themselves, where they are known. */
    locals?: BeachLocals;
}

export interface SpellMatch {
    /** What makes this occurrence one: "rain:2026-12-03", "beach:2026-12-05", "pantry:2026-12-01". */
    key: string;
    day: string | null;
    details: SpellCastDetails;
}

export interface SpellEvaluation {
    /** The forecast (or the pantry) could be read. */
    available: boolean;
    /** Every occurrence that meets the rule, soonest first. */
    matches: SpellMatch[];
    /** The first match, or the nearest miss (for a preview). */
    closest: SpellMatch | null;
}

const weatherDetails = (day: ForecastDay, matched: boolean, threshold?: number): SpellCastDetails => ({
    matched,
    rainChancePct: day.rainChancePct,
    rainMm: day.rainMm,
    tempMaxC: day.tempMaxC,
    tempMinC: day.tempMinC,
    windKmh: day.windMaxKmh,
    windGustKmh: day.windGustKmh,
    windDirectionDeg: day.windDirectionDeg,
    ...(threshold === undefined ? {} : { threshold }),
});

const UNAVAILABLE: SpellEvaluation = { available: false, matches: [], closest: null };

/** How the beaches are looked at for a day: `live` for how they are right now. */
export const outlookDayOf = (
    assessment: BeachDayAssessment | null,
    criteria: BeachCriteria,
    context: Pick<SpellContext, 'today' | 'locals'>,
    live = false,
): OutlookDay => ({
    date: assessment?.day.date ?? context.today,
    live,
    home: assessment?.day ?? null,
    homeRainBeforeMm: assessment?.rainBeforeMm ?? null,
    criteria,
    locals: context.locals ?? new Map(),
});

/** What a rule sees: pure, the same input always gives the same answer. */
export const evaluateSpell = (trigger: SpellTriggerType, config: SpellConfig, context: SpellContext): SpellEvaluation => {
    if (trigger === 'pantry_expiring') {
        if (!context.pantry) return UNAVAILABLE;
        const within = config.withinDays ?? 3;
        const until = addDays(context.today, within);
        const items = context.pantry
            .filter((item) => item.expiresOn >= context.today && item.expiresOn <= until && (item.quantity === null || item.quantity > 0))
            .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn) || a.name.localeCompare(b.name));
        const match: SpellMatch = {
            key: `pantry:${context.today}`,
            day: null,
            details: {
                matched: items.length > 0,
                items: items.slice(0, 6).map((item) => ({ name: item.name, expiresOn: item.expiresOn })),
                itemCount: items.length,
                threshold: within,
            },
        };
        return { available: true, matches: items.length > 0 ? [match] : [], closest: match };
    }

    const forecast = context.forecast;
    if (!forecast || forecast.status !== 'ok' || forecast.days.length === 0) return UNAVAILABLE;

    if (trigger === 'beach_day') {
        const criteria = beachCriteriaOf(config);
        const assessed = assessBeachDays(forecast, criteria);
        const ahead = daysStillToCome(assessed, forecast.today, context.todayIsOver === true);
        const toMatch = (assessment: BeachDayAssessment): SpellMatch => {
            const best = rankBeaches(context.beaches, outlookDayOf(assessment, criteria, context))[0];
            return {
                key: `beach:${assessment.day.date}`,
                day: assessment.day.date,
                details: {
                    ...weatherDetails(assessment.day, assessment.matches),
                    waterQuality: assessment.waterQuality,
                    beach: best ? { name: best.beach.name, shelter: best.shelter, crowd: best.crowd } : null,
                },
            };
        };
        const matches = ahead.filter((assessment) => assessment.matches).map(toMatch);
        const nearest = [...(ahead.length > 0 ? ahead : assessed)].sort((a, b) => a.reasons.length - b.reasons.length)[0];
        return { available: true, matches, closest: matches[0] ?? (nearest ? toMatch(nearest) : null) };
    }

    const days = forecast.days.slice(0, (config.withinDays ?? 1) + 1);
    let threshold: number;
    let meets: (day: ForecastDay) => boolean;
    let measure: (day: ForecastDay) => number;
    switch (trigger) {
        case 'rain':
            threshold = config.thresholdPct ?? 60;
            meets = (day) => day.rainChancePct >= threshold;
            measure = (day) => day.rainChancePct;
            break;
        case 'heat':
            threshold = config.thresholdC ?? 32;
            meets = (day) => day.tempMaxC >= threshold;
            measure = (day) => day.tempMaxC;
            break;
        case 'cold':
            threshold = config.thresholdC ?? 3;
            meets = (day) => day.tempMinC <= threshold;
            // The coldest night is the nearest miss.
            measure = (day) => -day.tempMinC;
            break;
        default:
            threshold = config.thresholdKmh ?? 45;
            meets = (day) => day.windMaxKmh >= threshold;
            measure = (day) => day.windMaxKmh;
    }
    const matches = days.filter(meets).map((day) => ({
        key: `${trigger}:${day.date}`,
        day: day.date,
        details: weatherDetails(day, true, threshold),
    }));
    if (matches.length > 0) return { available: true, matches, closest: matches[0] };
    const nearest = days.reduce<ForecastDay | null>((best, day) => (!best || measure(day) > measure(best) ? day : best), null);
    return {
        available: true,
        matches,
        closest: nearest ? { key: `${trigger}:${nearest.date}`, day: nearest.date, details: weatherDetails(nearest, false, threshold) } : null,
    };
};

// ─── Casting (pure) ────────────────────────────────────────────────────────

export interface CastPlanInput {
    rule: { enabled: boolean; actionType: SpellActionType; cooldownHours: number; lastTriggeredAt: Date | null };
    match: SpellMatch | null;
    now: Date;
    /** This occurrence was already cast by this rule. */
    alreadyCast: boolean;
    /** A to-do this rule added that nobody has ticked off yet. */
    openTaskId: string | null;
}

export type CastPlan =
    | { cast: false; reason: 'disabled' | 'no_match' | 'already_cast' | 'cooldown' }
    | { cast: true; showBanner: boolean; addTask: boolean; linkTaskId: string | null };

/** The end of a rule's cooldown, or null when it is not resting. */
export const cooldownUntil = (lastTriggeredAt: Date | null, cooldownHours: number, now: Date): Date | null => {
    if (!lastTriggeredAt || cooldownHours <= 0) return null;
    const until = new Date(lastTriggeredAt.getTime() + cooldownHours * HOUR_MS);
    return until > now ? until : null;
};

/**
 * Whether a rule casts now, and how. The cooldown and the once-per-occurrence
 * rule keep banners from repeating; an open to-do from the same rule is
 * linked again rather than added twice.
 */
export const planCast = ({ rule, match, now, alreadyCast, openTaskId }: CastPlanInput): CastPlan => {
    if (!rule.enabled) return { cast: false, reason: 'disabled' };
    if (!match) return { cast: false, reason: 'no_match' };
    if (alreadyCast) return { cast: false, reason: 'already_cast' };
    if (cooldownUntil(rule.lastTriggeredAt, rule.cooldownHours, now)) return { cast: false, reason: 'cooldown' };
    const wantsTask = rule.actionType !== 'banner';
    return {
        cast: true,
        showBanner: rule.actionType !== 'task',
        addTask: wantsTask && !openTaskId,
        linkTaskId: wantsTask ? openTaskId : null,
    };
};

/** A banner lasts until the end of the day it is about (at home), else a day; at least an hour. */
export const castExpiry = (day: string | null, zone: string | null, now: Date): Date => {
    const floor = now.getTime() + HOUR_MS;
    if (day) {
        const next = `${addDays(day, 1)}T00:00:00`;
        const end = zone ? instantInZone(next, zone) : new Date(`${next}Z`);
        if (!Number.isNaN(end.getTime())) return new Date(Math.max(end.getTime(), floor));
    }
    return new Date(now.getTime() + 24 * HOUR_MS);
};

/** The to-do's title: the family's own, or a sensible one; the pantry's names what to use up. */
export const taskTitleFor = (trigger: SpellTriggerType, config: SpellConfig, match: SpellMatch | null): string => {
    const base = config.taskTitle?.trim() || DEFAULT_TASK_TITLES[trigger];
    const items = match?.details.items ?? [];
    if (trigger === 'pantry_expiring' && items.length > 0) {
        const names = items.slice(0, 3).map((item) => item.name).join(', ');
        const more = (match?.details.itemCount ?? items.length) - 3;
        return `${base}: ${names}${more > 0 ? ` +${more}` : ''}`.slice(0, 255);
    }
    return base.slice(0, 255);
};

// ─── Rows ──────────────────────────────────────────────────────────────────

const iso = (value: unknown): string | null => {
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'string' && value) {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? null : date.toISOString();
    }
    return null;
};

export const authorOf = (name: unknown): SpellAuthor | null => {
    if (typeof name !== 'string' || !name.trim()) return null;
    return { name: name.trim(), initial: name.trim().charAt(0).toLocaleUpperCase() };
};

interface RuleRow {
    id: string;
    enabled: boolean;
    name: string;
    trigger_type: SpellTriggerType;
    config: unknown;
    action_type: SpellActionType;
    cooldown_hours: number;
    last_triggered_at: Date | string | null;
    created_at: Date | string;
    created_by_name: string | null;
}

const ruleWriteOf = (row: RuleRow): RuleWrite => ({
    enabled: row.enabled,
    name: row.name,
    triggerType: row.trigger_type,
    config: parseSpellConfig(row.trigger_type, row.config),
    actionType: row.action_type,
    cooldownHours: row.cooldown_hours,
});

export const loadRuleRows = async (run: QueryFn, familyId: string, ruleId?: string): Promise<RuleRow[]> => {
    const result = await run(
        `SELECT r.id, r.enabled, r.name, r.trigger_type, r.config, r.action_type, r.cooldown_hours,
                r.last_triggered_at, r.created_at, u.name AS created_by_name
         FROM spell_rules r LEFT JOIN users u ON u.id = r.created_by
         WHERE r.user_id = $1 ${ruleId ? 'AND r.id = $2' : ''}
         ORDER BY r.created_at, r.id`,
        ruleId ? [familyId, ruleId] : [familyId],
    );
    return result.rows as RuleRow[];
};

export const loadRuleWrite = async (familyId: string, ruleId: string): Promise<RuleWrite | null> => {
    const [row] = await loadRuleRows(query, familyId, ruleId);
    return row ? ruleWriteOf(row) : null;
};

const toRule = (row: RuleRow, status: SpellStatus | null): SpellRule => ({
    id: row.id,
    ...ruleWriteOf(row),
    lastTriggeredAt: iso(row.last_triggered_at),
    createdBy: authorOf(row.created_by_name),
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
    status,
});

interface CastRow {
    id: string;
    rule_id: string | null;
    rule_name: string;
    trigger_type: SpellTriggerType;
    day: string | null;
    details: unknown;
    is_test: boolean;
    show_banner: boolean;
    task_id: string | null;
    cast_at: Date | string;
    expires_at: Date | string;
}

const CAST_COLUMNS = 'id, rule_id, rule_name, trigger_type, day, details, is_test, show_banner, task_id, cast_at, expires_at';

const toBanner = (row: CastRow): SpellBanner => ({
    id: row.id,
    ruleId: row.rule_id,
    ruleName: row.rule_name,
    triggerType: row.trigger_type,
    day: row.day ? String(row.day).slice(0, 10) : null,
    details: (asObject(row.details) ?? { matched: false }) as unknown as SpellCastDetails,
    isTest: row.is_test,
    showBanner: row.show_banner,
    taskId: row.task_id,
    castAt: iso(row.cast_at) ?? new Date(0).toISOString(),
    expiresAt: iso(row.expires_at) ?? new Date(0).toISOString(),
});

interface BeachRow {
    id: string;
    name: string;
    region: string | null;
    facing_direction: CompassPoint;
    vibe_notes: string | null;
    popularity_tier: BeachPopularityTier;
    epa_site_slug: string | null;
    custom_link: string | null;
    latitude: number | string | null;
    longitude: number | string | null;
    created_at: Date | string;
    created_by_name: string | null;
}

const coordinate = (value: number | string | null | undefined): number | null => {
    const degrees = value === null || value === undefined || value === '' ? NaN : Number(value);
    return Number.isFinite(degrees) ? degrees : null;
};

export const toBeach = (row: BeachRow): FavouriteBeach => ({
    id: row.id,
    name: row.name,
    region: row.region,
    facingDirection: row.facing_direction,
    vibeNotes: row.vibe_notes,
    popularityTier: row.popularity_tier,
    epaSiteSlug: row.epa_site_slug,
    customLink: row.custom_link,
    latitude: coordinate(row.latitude),
    longitude: coordinate(row.longitude),
    createdBy: authorOf(row.created_by_name),
    createdAt: iso(row.created_at) ?? new Date(0).toISOString(),
});

export const loadBeaches = async (familyId: string, beachId?: string, run: QueryFn = query): Promise<FavouriteBeach[]> => {
    const result = await run(
        `SELECT b.id, b.name, b.region, b.facing_direction, b.vibe_notes, b.popularity_tier, b.epa_site_slug,
                b.custom_link, b.latitude, b.longitude, b.created_at, u.name AS created_by_name
         FROM favourite_beaches b LEFT JOIN users u ON u.id = b.created_by
         WHERE b.user_id = $1 ${beachId ? 'AND b.id = $2' : ''}
         ORDER BY b.name, b.id`,
        beachId ? [familyId, beachId] : [familyId],
    );
    return (result.rows as BeachRow[]).map(toBeach);
};

// ─── Favourite Beaches (validation) ────────────────────────────────────────

export interface BeachWrite {
    name: string;
    region: string | null;
    facingDirection: CompassPoint;
    vibeNotes: string | null;
    popularityTier: BeachPopularityTier;
    epaSiteSlug: string | null;
    customLink: string | null;
    latitude: number | null;
    longitude: number | null;
}

/** Saves a new favourite beach, signed by who added it. */
export const insertBeach = async (run: QueryFn, familyId: string, beach: BeachWrite, actorId: string | null | undefined): Promise<string> => {
    const created = await run(
        `INSERT INTO favourite_beaches
             (user_id, name, region, facing_direction, vibe_notes, popularity_tier, epa_site_slug, custom_link, latitude, longitude, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
        [familyId, beach.name, beach.region, beach.facingDirection, beach.vibeNotes, beach.popularityTier, beach.epaSiteSlug,
            beach.customLink, beach.latitude, beach.longitude, actorId ?? null],
    );
    return created.rows[0].id as string;
};

/** Five decimals: about a metre, and the same place saved twice is the same number. */
const roundDegrees = (value: number): number => Math.round(value * 100_000) / 100_000;

const optionalText = (value: unknown, max: number): string | null | undefined => {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string') return undefined;
    const text = clip(value, max + 1);
    if (text.length > max) return undefined;
    return text || null;
};

const isHttpsLink = (value: string): boolean => {
    try {
        return new URL(value).protocol === 'https:';
    } catch {
        return false;
    }
};

export const beachWriteOf = (beach: FavouriteBeach): BeachWrite => ({
    name: beach.name,
    region: beach.region,
    facingDirection: beach.facingDirection,
    vibeNotes: beach.vibeNotes,
    popularityTier: beach.popularityTier,
    epaSiteSlug: beach.epaSiteSlug,
    customLink: beach.customLink,
    latitude: beach.latitude,
    longitude: beach.longitude,
});

/** A new beach (current null) or a partial update of one. */
export const validateBeachInput = (body: unknown, current: BeachWrite | null): { ok: true; beach: BeachWrite } | { ok: false; error: string } => {
    const input = asObject(body) as (FavouriteBeachInput & Record<string, unknown>) | null;
    if (!input) return { ok: false, error: 'invalid_payload' };
    const next: BeachWrite = current ? { ...current } : {
        name: '', region: null, facingDirection: 'S', vibeNotes: null, popularityTier: 'local_favourite', epaSiteSlug: null, customLink: null,
        latitude: null, longitude: null,
    };

    if ('name' in input || !current) {
        if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > MAX_NAME) return { ok: false, error: 'invalid_name' };
        next.name = clip(input.name, MAX_NAME);
    }
    if ('facingDirection' in input || !current) {
        if (!COMPASS_POINTS.includes(input.facingDirection as CompassPoint)) return { ok: false, error: 'invalid_facingDirection' };
        next.facingDirection = input.facingDirection as CompassPoint;
    }
    if ('popularityTier' in input) {
        if (!POPULARITY_TIERS.includes(input.popularityTier as BeachPopularityTier)) return { ok: false, error: 'invalid_popularityTier' };
        next.popularityTier = input.popularityTier as BeachPopularityTier;
    }
    const texts: Array<[keyof BeachWrite & keyof FavouriteBeachInput, number]> = [['region', MAX_NAME], ['vibeNotes', 500], ['epaSiteSlug', 120]];
    for (const [field, max] of texts) {
        if (!(field in input)) continue;
        const value = optionalText(input[field], max);
        if (value === undefined) return { ok: false, error: `invalid_${field}` };
        (next as unknown as Record<string, unknown>)[field] = value;
    }
    if ('customLink' in input) {
        const link = optionalText(input.customLink, 500);
        if (link === undefined || (link !== null && !isHttpsLink(link))) return { ok: false, error: 'invalid_customLink' };
        next.customLink = link;
    }
    for (const [field, limit] of [['latitude', 90], ['longitude', 180]] as const) {
        if (!(field in input)) continue;
        const value = input[field];
        if (value === null || value === undefined) next[field] = null;
        else if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit) next[field] = roundDegrees(value);
        else return { ok: false, error: `invalid_${field}` };
    }
    if ((next.latitude === null) !== (next.longitude === null)) return { ok: false, error: 'invalid_location' };
    return { ok: true, beach: next };
};

// ─── Reading the world ─────────────────────────────────────────────────────

/** Home: the coordinates the family set for the flight tracker (Noble Park by default). */
export const familyHome = async (familyId: string): Promise<{ latitude: number; longitude: number }> => {
    const result = await query('SELECT flight_tracker FROM users WHERE id = $1', [familyId]);
    const settings = parseFlightSettings(result.rows[0]?.flight_tracker);
    return { latitude: settings.latitude, longitude: settings.longitude };
};

const loadPantry = async (familyId: string, today: string): Promise<PantryEntry[]> => {
    const result = await query(
        `SELECT name, expires_on, quantity FROM pantry_items
         WHERE user_id = $1 AND expires_on IS NOT NULL AND expires_on BETWEEN $2 AND $3
         ORDER BY expires_on, name`,
        [familyId, today, addDays(today, PANTRY_WITHIN.max)],
    );
    return (result.rows as Array<{ name: string; expires_on: string; quantity: string | number | null }>).map((row) => {
        const quantity = row.quantity === null ? null : Number(row.quantity);
        return { name: row.name, expiresOn: String(row.expires_on).slice(0, 10), quantity: quantity !== null && Number.isFinite(quantity) ? quantity : null };
    });
};

export const loadSpellContext = async (
    familyId: string,
    now: Date,
    needs: { forecast: boolean; pantry: boolean; beaches?: boolean },
    options: { refresh?: boolean } = {},
): Promise<SpellContext & { zone: string | null }> => {
    // The forecast at home and the conditions at the beaches are three Open-Meteo
    // requests, each with its own limit: asked side by side, never one after the other.
    const forecastJob: Promise<SpellForecast | null> = needs.forecast
        ? familyHome(familyId).then((home) => fetchForecast(home.latitude, home.longitude, now))
        : Promise.resolve(null);
    const beachesJob: Promise<FavouriteBeach[]> = needs.beaches ? loadBeaches(familyId) : Promise.resolve([]);
    const localsJob = beachesJob.then((beaches) => fetchBeachConditions(pointsOf(beaches), now, { force: options.refresh }));
    const [forecast, familyZone, beaches, locals] = await Promise.all([forecastJob, familyTimeZone(familyId), beachesJob, localsJob]);
    const zone = forecast?.timezone ?? familyZone;
    const today = forecast?.status === 'ok' ? forecast.today : dayInZone(now, familyZone);
    const pantry = needs.pantry ? await loadPantry(familyId, today) : null;
    return { today, forecast, pantry, beaches, zone, locals, todayIsOver: isPastBeachCutoff(now, zone) };
};

const needsOf = (triggers: Iterable<SpellTriggerType>) => {
    const set = new Set(triggers);
    return {
        forecast: [...set].some((trigger) => WEATHER_TRIGGERS.has(trigger)),
        pantry: set.has('pantry_expiring'),
        beaches: set.has('beach_day'),
    };
};

const statusOf = (row: RuleRow, evaluation: SpellEvaluation, now: Date): SpellStatus => {
    const shown = evaluation.matches[0] ?? evaluation.closest;
    const until = cooldownUntil(row.last_triggered_at ? new Date(row.last_triggered_at) : null, row.cooldown_hours, now);
    return {
        matched: evaluation.matches.length > 0,
        available: evaluation.available,
        day: shown?.day ?? null,
        details: shown?.details ?? { matched: false, unavailable: !evaluation.available },
        cooldownUntil: until ? until.toISOString() : null,
    };
};

/** Every rule of the family, each with what it sees right now. */
export const listRules = async (familyId: string, now: Date = new Date()): Promise<SpellRule[]> => {
    const rows = await loadRuleRows(query, familyId);
    if (rows.length === 0) return [];
    const context = await loadSpellContext(familyId, now, needsOf(rows.map((row) => row.trigger_type)));
    return rows.map((row) => {
        const config = parseSpellConfig(row.trigger_type, row.config);
        return toRule(row, statusOf(row, evaluateSpell(row.trigger_type, config, context), now));
    });
};

export const getRule = async (familyId: string, ruleId: string, now: Date = new Date()): Promise<SpellRule | null> =>
    (await listRules(familyId, now)).find((rule) => rule.id === ruleId) ?? null;

// ─── Casting ───────────────────────────────────────────────────────────────

/**
 * Takes down the banners of a rule whose occurrence no longer holds (the rain
 * went away, the pantry was used up). One nobody acted on is forgotten, so
 * the occurrence can be cast again if it comes back; one with a to-do or
 * already dismissed only ends.
 */
const retractStale = async (familyId: string, ruleId: string, keys: string[], now: Date): Promise<boolean> => {
    const removed = await query(
        `DELETE FROM spell_casts
         WHERE user_id = $1 AND rule_id = $2 AND is_test = false AND task_id IS NULL AND dismissed_at IS NULL
           AND expires_at > $3 AND NOT (occurrence_key = ANY($4::text[]))
         RETURNING id`,
        [familyId, ruleId, now, keys],
    );
    const ended = await query(
        `UPDATE spell_casts SET expires_at = $3
         WHERE user_id = $1 AND rule_id = $2 AND is_test = false AND dismissed_at IS NULL
           AND expires_at > $3 AND NOT (occurrence_key = ANY($4::text[]))
         RETURNING id`,
        [familyId, ruleId, now, keys],
    );
    return removed.rows.length + ended.rows.length > 0;
};

/** Ends every live banner of a rule (switched off). */
export const endRuleBanners = async (familyId: string, ruleId: string, now: Date = new Date()): Promise<void> => {
    await query(
        'UPDATE spell_casts SET expires_at = $3 WHERE user_id = $1 AND rule_id = $2 AND expires_at > $3',
        [familyId, ruleId, now],
    );
};

/**
 * Casts what is due for one family: every enabled rule (or the one named)
 * is evaluated, then cast at most once per occurrence, outside its cooldown,
 * with at most one open to-do per rule. Tells the apps what changed.
 */
export const castSpells = async (
    familyId: string,
    now: Date = new Date(),
    options: { ruleId?: string } = {},
): Promise<{ cast: number; tasksAdded: number }> => {
    const rows = (await loadRuleRows(query, familyId, options.ruleId)).filter((row) => row.enabled);
    if (rows.length === 0) return { cast: 0, tasksAdded: 0 };
    const context = await loadSpellContext(familyId, now, needsOf(rows.map((row) => row.trigger_type)));

    let cast = 0;
    let tasksAdded = 0;
    let changed = false;
    for (const row of rows) {
        const rule = ruleWriteOf(row);
        const evaluation = evaluateSpell(rule.triggerType, rule.config, context);
        if (evaluation.available && await retractStale(familyId, row.id, evaluation.matches.map((m) => m.key), now)) changed = true;
        const match = evaluation.matches[0] ?? null;
        if (!match) continue;

        const earlier = await query(
            'SELECT 1 FROM spell_casts WHERE rule_id = $1 AND occurrence_key = $2 AND is_test = false LIMIT 1',
            [row.id, match.key],
        );
        const open = await query(
            `SELECT c.task_id FROM spell_casts c JOIN tasks t ON t.id = c.task_id
             WHERE c.rule_id = $1 AND t.is_completed = false
             ORDER BY c.cast_at DESC LIMIT 1`,
            [row.id],
        );
        const plan = planCast({
            rule: { ...rule, lastTriggeredAt: row.last_triggered_at ? new Date(row.last_triggered_at) : null },
            match,
            now,
            alreadyCast: earlier.rows.length > 0,
            openTaskId: (open.rows[0]?.task_id as string | undefined) ?? null,
        });
        if (!plan.cast) continue;

        const added = await withTransaction(async (tx) => {
            // The claim: a second run casting the same occurrence stops here.
            const claimed = await tx.query(
                `INSERT INTO spell_casts (user_id, rule_id, rule_name, trigger_type, occurrence_key, day, details, show_banner, is_test, cast_at, expires_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, false, $9, $10)
                 ON CONFLICT (rule_id, occurrence_key) WHERE is_test = false DO NOTHING
                 RETURNING id`,
                [familyId, row.id, rule.name, rule.triggerType, match.key, match.day, JSON.stringify(match.details),
                    plan.showBanner, now, castExpiry(match.day, context.zone, now)],
            );
            if (claimed.rows.length === 0) return null;
            let taskId = plan.linkTaskId;
            let newTask = false;
            if (plan.addTask) {
                const task = await tx.query(
                    `INSERT INTO tasks (user_id, title, description, due_date) VALUES ($1, $2, $3, $4) RETURNING id`,
                    [familyId, taskTitleFor(rule.triggerType, rule.config, match), `${rule.name} (Circe Spells)`, match.day ?? context.today],
                );
                taskId = task.rows[0].id as string;
                newTask = true;
            }
            if (taskId) await tx.query('UPDATE spell_casts SET task_id = $1 WHERE id = $2', [taskId, claimed.rows[0].id]);
            await tx.query('UPDATE spell_rules SET last_triggered_at = $1 WHERE id = $2', [now, row.id]);
            return { newTask };
        });
        if (!added) continue;
        cast += 1;
        if (added.newTask) tasksAdded += 1;
        logger.info('spells.cast', { ruleId: row.id, trigger: rule.triggerType, occurrence: match.key, task: added.newTask });
    }

    if (cast > 0 || changed) broadcast(familyId, { type: 'update', entity: 'spells', action: 'updated' });
    if (tasksAdded > 0) broadcast(familyId, { type: 'update', entity: 'tasks', action: 'created' });
    return { cast, tasksAdded };
};

/**
 * "Test Rule Now": what the rule sees, shown on the Kiosk for a few minutes
 * as a test banner, whether or not it would be cast. Never adds a to-do,
 * ignores and keeps the cooldown.
 */
export const testSpell = async (familyId: string, ruleId: string, now: Date = new Date()): Promise<SpellTestResult | null> => {
    const [row] = await loadRuleRows(query, familyId, ruleId);
    if (!row) return null;
    const rule = ruleWriteOf(row);
    const context = await loadSpellContext(familyId, now, needsOf([rule.triggerType]));
    const evaluation = evaluateSpell(rule.triggerType, rule.config, context);
    const matched = evaluation.matches.length > 0;
    const shown = evaluation.matches[0] ?? evaluation.closest;
    const details: SpellCastDetails = shown
        ? { ...shown.details, matched }
        : { matched: false, unavailable: !evaluation.available };

    await query('DELETE FROM spell_casts WHERE user_id = $1 AND rule_id = $2 AND is_test = true', [familyId, ruleId]);
    const inserted = await query(
        `INSERT INTO spell_casts (user_id, rule_id, rule_name, trigger_type, occurrence_key, day, details, show_banner, is_test, cast_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, true, true, $8, $9)
         RETURNING ${CAST_COLUMNS}`,
        [familyId, ruleId, rule.name, rule.triggerType, `test:${now.getTime()}`, shown?.day ?? null, JSON.stringify(details),
            now, new Date(now.getTime() + TEST_BANNER_MINUTES * 60_000)],
    );
    broadcast(familyId, { type: 'update', entity: 'spells', action: 'updated' });
    const until = cooldownUntil(row.last_triggered_at ? new Date(row.last_triggered_at) : null, row.cooldown_hours, now);
    return {
        matched,
        banner: toBanner(inserted.rows[0] as CastRow),
        taskTitle: rule.actionType === 'banner' ? null : taskTitleFor(rule.triggerType, rule.config, shown ?? null),
        cooldownUntil: until ? until.toISOString() : null,
    };
};

/** The banners the Kiosk shows now: live, not dismissed, tests first, newest first. */
export const activeBanners = async (familyId: string, now: Date = new Date()): Promise<SpellBanner[]> => {
    const result = await query(
        `SELECT ${CAST_COLUMNS} FROM spell_casts
         WHERE user_id = $1 AND show_banner = true AND dismissed_at IS NULL AND expires_at > $2
         ORDER BY is_test DESC, cast_at DESC
         LIMIT ${BANNERS_SHOWN}`,
        [familyId, now],
    );
    return (result.rows as CastRow[]).map(toBanner);
};

/** Dismisses a banner for the whole family. False when there is no such live banner. */
export const dismissBanner = async (familyId: string, castId: string, actorId: string | undefined, now: Date = new Date()): Promise<boolean> => {
    const result = await query(
        `UPDATE spell_casts SET dismissed_at = $3, dismissed_by = $4
         WHERE id = $1 AND user_id = $2 AND dismissed_at IS NULL
         RETURNING id`,
        [castId, familyId, now, actorId ?? null],
    );
    if (result.rows.length === 0) return false;
    broadcast(familyId, { type: 'update', entity: 'spells', action: 'updated' });
    return true;
};

// ─── Beach Day ─────────────────────────────────────────────────────────────

export interface BeachPlan {
    ruleId: string | null;
    criteria: BeachCriteria;
    context: SpellContext;
    /** Every day of the forecast, further than the criteria look. */
    allDays: BeachDayAssessment[];
    /** The days the criteria look at, today first. */
    days: BeachDayAssessment[];
    nextDay: BeachDayAssessment | null;
}

/** Everything the Beach Day panel and the suggestions are worked out from. */
export const loadBeachPlan = async (familyId: string, now: Date = new Date(), options: { refresh?: boolean } = {}): Promise<BeachPlan> => {
    const rules = (await loadRuleRows(query, familyId)).filter((row) => row.trigger_type === 'beach_day');
    const rule = rules.find((row) => row.enabled) ?? rules[0] ?? null;
    const criteria = rule ? beachCriteriaOf(parseSpellConfig('beach_day', rule.config)) : { ...BEACH_CRITERIA_DEFAULTS };
    const context = await loadSpellContext(familyId, now, { forecast: true, pantry: false, beaches: true }, options);
    const allDays = context.forecast?.status === 'ok' ? assessBeachDays(context.forecast, { ...criteria, withinDays: LIMITS.withinDays.max }) : [];
    const days = allDays.slice(0, criteria.withinDays + 1);
    const nextDay = daysStillToCome(days, context.today, context.todayIsOver === true).find((assessment) => assessment.matches) ?? null;
    return { ruleId: rule?.id ?? null, criteria, context, allDays, days, nextDay };
};

/** The family's beaches for a day of the plan; `null` is today without a forecast. */
export const rankingFor = ({ context, criteria }: BeachPlan, assessment: BeachDayAssessment | null): BeachRanking => {
    const live = !assessment || assessment.day.date === context.today;
    return { assessment, beaches: rankBeaches(context.beaches, outlookDayOf(assessment, criteria, context, live)) };
};

/** The Beach Day panel: the next good day for the family's criteria, and every beach as it is now and on that day. */
export const beachDayOverview = async (familyId: string, now: Date = new Date(), options: { refresh?: boolean } = {}): Promise<BeachDayOverview> => {
    const plan = await loadBeachPlan(familyId, now, options);
    const { context, nextDay } = plan;
    const today = rankingFor(plan, plan.days[0] ?? null);
    const read = today.beaches.flatMap(({ conditions }) => (conditions.fetchedAt ? [conditions.fetchedAt] : []));
    return {
        forecastStatus: context.forecast?.status === 'ok' ? 'ok' : 'unavailable',
        criteria: plan.criteria,
        ruleId: plan.ruleId,
        todayIsOver: context.todayIsOver === true,
        nextDay,
        days: plan.days,
        today,
        next: nextDay ? (nextDay === plan.days[0] ? today : rankingFor(plan, nextDay)) : null,
        conditionsFetchedAt: read.sort()[0] ?? null,
        epaMapUrl: EPA_MAP_URL,
    };
};

/** The forecast at home, as the spells read it. */
export const homeForecast = async (familyId: string, now: Date = new Date()): Promise<SpellForecast> => {
    const home = await familyHome(familyId);
    return fetchForecast(home.latitude, home.longitude, now);
};

// ─── Scheduler ─────────────────────────────────────────────────────────────

/** One scheduler pass: every family with an enabled rule. */
export const castAllSpells = async (now: Date = new Date()): Promise<void> => {
    try {
        const families = await query('SELECT DISTINCT user_id FROM spell_rules WHERE enabled = true');
        for (const family of families.rows as Array<{ user_id: string }>) {
            try {
                await castSpells(family.user_id, now);
            } catch (error) {
                logger.error('spells.cast_failed', { error: error instanceof Error ? error.message : String(error) });
            }
        }
    } catch (error) {
        logger.error('spells.scheduler_error', { error: error instanceof Error ? error.message : String(error) });
    }
};

const pruneSpellCasts = async (): Promise<void> => {
    try {
        await query("DELETE FROM spell_casts WHERE expires_at < now() - interval '60 days'");
    } catch (error) {
        logger.error('spells.prune_error', { error: error instanceof Error ? error.message : String(error) });
    }
};

export const startSpellScheduler = (): void => {
    const timezone = serverTimeZone();
    cron.schedule('*/30 * * * *', () => { void castAllSpells(); }, { timezone });
    cron.schedule('41 3 * * *', () => { void pruneSpellCasts(); }, { timezone });
    // A first pass shortly after start, not on the hour.
    setTimeout(() => { void castAllSpells(); }, 60_000).unref();
    logger.info('spells.scheduler_started', { timezone });
};
