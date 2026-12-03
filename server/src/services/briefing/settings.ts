// Circe Morning Briefing: the household's settings (migration circe/0007),
// "Dismiss for today", and the daily claim that keeps the push to once a day.
//
// One row per family, on the owner. No row means the defaults, so a family
// that never opened the Settings section still gets the Kiosk card.

import { z } from 'zod';
import type { MorningBriefingSettings, MorningBriefingSettingsUpdate } from '@openfamily/shared';
import { query, type QueryFn } from '../../db';
import { spellTimeZone } from '../castSpell/prompt';

export const SEND_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Without a row: on, 07:00, every section, no push and no Gemini summary. */
export const BRIEFING_DEFAULTS: Readonly<Omit<MorningBriefingSettings, 'timeZone' | 'lastSentDate'>> = Object.freeze({
    enabled: true,
    sendTime: '07:00',
    includeCalendar: true,
    includeTasks: true,
    includePantry: true,
    includeWeather: true,
    includeBeachDay: true,
    pushEnabled: false,
    aiSummaryEnabled: false,
});

type Editable = keyof MorningBriefingSettingsUpdate;

/** Each editable field and its column. Typed so a field added to the shared type and forgotten here fails to compile. */
const COLUMNS: { [K in Editable]-?: string } = {
    enabled: 'enabled',
    sendTime: 'send_time',
    includeCalendar: 'include_calendar',
    includeTasks: 'include_tasks',
    includePantry: 'include_pantry',
    includeWeather: 'include_weather',
    includeBeachDay: 'include_beach_day',
    pushEnabled: 'push_enabled',
    aiSummaryEnabled: 'ai_summary_enabled',
};
const EDITABLE = Object.keys(COLUMNS) as Editable[];

/** PUT /api/circe/briefing/settings: any of the fields, at least one, nothing else. */
export const SettingsUpdateSchema = z.strictObject({
    enabled: z.boolean().optional(),
    sendTime: z.string().regex(SEND_TIME_PATTERN, { error: 'a time of day, as HH:mm (24 h)' }).optional(),
    includeCalendar: z.boolean().optional(),
    includeTasks: z.boolean().optional(),
    includePantry: z.boolean().optional(),
    includeWeather: z.boolean().optional(),
    includeBeachDay: z.boolean().optional(),
    pushEnabled: z.boolean().optional(),
    aiSummaryEnabled: z.boolean().optional(),
}).refine((update) => Object.values(update).some((value) => value !== undefined), { error: 'nothing to change' });

/** POST /api/circe/briefing/test-push */
export const TestPushSchema = z.strictObject({
    endpoint: z.url({ protocol: /^https$/, error: 'this device\'s push subscription endpoint' }).max(2048),
});

// The Zod types and the shared wire types must stay the same contract.
type Assert<T extends true> = T;
export type SettingsContractHolds = Assert<z.infer<typeof SettingsUpdateSchema> extends MorningBriefingSettingsUpdate ? true : false>;
export type SettingsContractHoldsBack = Assert<Required<MorningBriefingSettingsUpdate> extends Required<z.infer<typeof SettingsUpdateSchema>> ? true : false>;

export interface SettingsRow {
    timezone: string | null;
    has_settings: boolean;
    enabled: boolean | null;
    send_time: string | null;
    include_calendar: boolean | null;
    include_tasks: boolean | null;
    include_pantry: boolean | null;
    include_weather: boolean | null;
    include_beach_day: boolean | null;
    push_enabled: boolean | null;
    ai_summary_enabled: boolean | null;
    last_sent_date: string | null;
    dismissed_date: string | null;
}

const flag = (value: boolean | null | undefined, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

/** A row (or none) as the settings, completed with the defaults. */
export const settingsOf = (row: Partial<SettingsRow> | undefined): MorningBriefingSettings => ({
    enabled: flag(row?.enabled, BRIEFING_DEFAULTS.enabled),
    sendTime: typeof row?.send_time === 'string' && SEND_TIME_PATTERN.test(row.send_time) ? row.send_time : BRIEFING_DEFAULTS.sendTime,
    includeCalendar: flag(row?.include_calendar, BRIEFING_DEFAULTS.includeCalendar),
    includeTasks: flag(row?.include_tasks, BRIEFING_DEFAULTS.includeTasks),
    includePantry: flag(row?.include_pantry, BRIEFING_DEFAULTS.includePantry),
    includeWeather: flag(row?.include_weather, BRIEFING_DEFAULTS.includeWeather),
    includeBeachDay: flag(row?.include_beach_day, BRIEFING_DEFAULTS.includeBeachDay),
    pushEnabled: flag(row?.push_enabled, BRIEFING_DEFAULTS.pushEnabled),
    aiSummaryEnabled: flag(row?.ai_summary_enabled, BRIEFING_DEFAULTS.aiSummaryEnabled),
    lastSentDate: row?.last_sent_date ?? null,
    timeZone: spellTimeZone(row?.timezone),
});

export interface LoadedSettings {
    settings: MorningBriefingSettings;
    /** The day somebody tapped "Dismiss for today", YYYY-MM-DD. */
    dismissedDate: string | null;
    /** The family's raw household_prefs, for the units. */
    householdPrefs: string | null;
    /** users.disabled_modules, to leave out a module the family switched off. */
    disabledModules: string | null;
}

const SELECT_SETTINGS = `SELECT u.timezone, u.household_prefs, u.disabled_modules,
        (s.user_id IS NOT NULL) AS has_settings,
        s.enabled, s.send_time, s.include_calendar, s.include_tasks, s.include_pantry,
        s.include_weather, s.include_beach_day, s.push_enabled, s.ai_summary_enabled,
        to_char(s.last_sent_date, 'YYYY-MM-DD') AS last_sent_date,
        to_char(s.dismissed_date, 'YYYY-MM-DD') AS dismissed_date
     FROM users u LEFT JOIN morning_briefing_settings s ON s.user_id = u.id
     WHERE u.id = $1`;

/** The family's settings, a plain SELECT (Cast a Spell reads it through its read-only handle). */
export const loadBriefingSettings = async (familyId: string, run: QueryFn = query): Promise<LoadedSettings> => {
    const result = await run(SELECT_SETTINGS, [familyId]);
    const row = result.rows[0] as (SettingsRow & { household_prefs: string | null; disabled_modules: string | null }) | undefined;
    return {
        settings: settingsOf(row),
        dismissedDate: row?.dismissed_date ?? null,
        householdPrefs: row?.household_prefs ?? null,
        disabledModules: row?.disabled_modules ?? null,
    };
};

/**
 * Saves the fields given, and only those: the row is created with the
 * defaults for the rest, and an existing row keeps what another screen saved
 * meanwhile in any field this update does not name.
 */
export const saveBriefingSettings = async (
    familyId: string,
    update: MorningBriefingSettingsUpdate,
    actorId: string | null | undefined,
    run: QueryFn = query,
): Promise<void> => {
    const given = EDITABLE.filter((field) => update[field] !== undefined);
    if (given.length === 0) return;
    const merged = { ...BRIEFING_DEFAULTS, ...Object.fromEntries(given.map((field) => [field, update[field]])) };
    const params: unknown[] = [familyId, actorId ?? null];
    const placeholders = EDITABLE.map((field) => {
        params.push(merged[field]);
        return `$${params.length}`;
    });
    const sets = given.map((field) => `${COLUMNS[field]} = EXCLUDED.${COLUMNS[field]}`);
    await run(
        `INSERT INTO morning_briefing_settings (user_id, updated_by, ${EDITABLE.map((field) => COLUMNS[field]).join(', ')})
         VALUES ($1, $2, ${placeholders.join(', ')})
         ON CONFLICT (user_id) DO UPDATE SET ${sets.join(', ')}, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        params,
    );
};

/** "Dismiss for today" on the Kiosk: the whole family's card, until tomorrow. */
export const dismissForToday = async (familyId: string, today: string, actorId: string | null | undefined, run: QueryFn = query): Promise<void> => {
    await run(
        `INSERT INTO morning_briefing_settings (user_id, dismissed_date, dismissed_by)
         VALUES ($1, $2::date, $3)
         ON CONFLICT (user_id) DO UPDATE SET dismissed_date = EXCLUDED.dismissed_date, dismissed_by = EXCLUDED.dismissed_by, updated_at = now()`,
        [familyId, today, actorId ?? null],
    );
};

/** Brings the card back on the day it was dismissed (the Kiosk's Undo, or Settings). */
export const undismiss = async (familyId: string, today: string, run: QueryFn = query): Promise<void> => {
    await run(
        `UPDATE morning_briefing_settings SET dismissed_date = NULL, dismissed_by = NULL, updated_at = now()
         WHERE user_id = $1 AND dismissed_date = $2::date`,
        [familyId, today],
    );
};

/**
 * Takes the day's push for this family, or learns that it was already taken.
 * One statement, so two passes at once (or a pass after a restart) cannot
 * both win: only the one whose UPDATE moved last_sent_date to today sends.
 * Claimed before sending: a push lost on the way is not sent twice, which is
 * the better failure for a morning summary.
 */
export const claimDailySend = async (familyId: string, today: string, run: QueryFn = query): Promise<boolean> => {
    const result = await run(
        `UPDATE morning_briefing_settings SET last_sent_date = $2::date
         WHERE user_id = $1 AND enabled AND push_enabled
           AND (last_sent_date IS NULL OR last_sent_date < $2::date)
         RETURNING user_id`,
        [familyId, today],
    );
    return (result.rowCount ?? result.rows.length) > 0;
};

export interface DueFamilyRow {
    user_id: string;
    timezone: string | null;
    send_time: string;
    last_sent_date: string | null;
}

/** The families whose daily push is on, with what the scheduler needs to decide. */
export const familiesWithPush = async (run: QueryFn = query): Promise<DueFamilyRow[]> =>
    (await run(
        `SELECT s.user_id, u.timezone, s.send_time, to_char(s.last_sent_date, 'YYYY-MM-DD') AS last_sent_date
         FROM morning_briefing_settings s JOIN users u ON u.id = s.user_id
         WHERE s.enabled AND s.push_enabled`,
    )).rows as DueFamilyRow[];
