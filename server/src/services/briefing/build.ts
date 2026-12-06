// Circe Morning Briefing: gathering the day. Each part is read on its own,
// with its own time limit: a forecast that is offline or a calendar that fails
// leaves its part "unavailable" and the rest of the briefing stands. The
// assembling itself is a pure function, tested without a database.

import type {
    BriefingBeach,
    BriefingBeachDay,
    BriefingBinNight,
    BriefingEvent,
    BriefingPantryItem,
    BriefingRoutineItem,
    BriefingSectionStatus,
    BriefingSummary,
    BriefingTask,
    BriefingWeather,
    HouseholdUnits,
    MorningBriefing,
    MorningBriefingSettings,
    RankedBeach,
} from '@openfamily/shared';
import { query, type QueryFn } from '../../db';
import { parseHouseholdPreferences } from '../../lib/householdPreferences';
import logger from '../../lib/logger';
import { beachDayOverview, homeForecast } from '../../lib/spells';
import { addDays, dayInZone } from '../../lib/timeZone';
import { listAppointments } from '../../routes/appointments';
import { parseDisabledModules } from '../../routes/userSettings';
import { extractBriefingRoutines } from '../routines/schedule';
import { loadRoutinesOverview } from '../routines/store';
import { loadBriefingSettings } from './settings';
import { plainSummary, pushText, skyOf } from './text';

/** Each list shows this many; `more` counts the rest. */
export const LIST_CAP = 8;
/** One part may take this long before it is shown as unavailable. */
export const SECTION_TIMEOUT_MS = 10_000;
/** "Expiring within 48 hours": today, tomorrow and the day after. */
export const PANTRY_DAYS_AHEAD = 2;

/** A part as read: left out, could not be read, or read (perhaps with nothing in it). */
export type Gathered<T> = { status: 'off' } | { status: 'unavailable' } | { status: 'read'; value: T };

export interface BriefingFacts {
    calendar: Gathered<BriefingEvent[]>;
    tasks: Gathered<BriefingTask[]>;
    pantry: Gathered<BriefingPantryItem[]>;
    weather: Gathered<BriefingWeather | null>;
    beachDay: Gathered<{ next: BriefingBeachDay | null; todayIsOver: boolean }>;
    routines?: Gathered<{ pendingPinned: BriefingRoutineItem[]; binNight: BriefingBinNight | null }>;
}

export interface AssembleInput {
    date: string;
    timeZone: string;
    generatedAt: string;
    units: HouseholdUnits;
    facts: BriefingFacts;
    dismissedToday: boolean;
    /** Gemini's, when there is one; the plain summary otherwise. */
    summary?: BriefingSummary;
}

const statusOf = <T>(part: Gathered<T>, has: (value: T) => boolean): BriefingSectionStatus =>
    (part.status === 'read' ? (has(part.value) ? 'ok' : 'empty') : part.status);

const listOf = <T>(part: Gathered<T[]>): T[] => (part.status === 'read' ? part.value : []);

/** The briefing from what was read. Pure: the same facts give the same briefing. */
export const assembleBriefing = (input: AssembleInput): MorningBriefing => {
    const { facts } = input;
    const events = listOf(facts.calendar);
    const tasks = listOf(facts.tasks);
    const pantry = listOf(facts.pantry);
    const weather = facts.weather.status === 'read' ? facts.weather.value : null;
    const beach = facts.beachDay.status === 'read' ? facts.beachDay.value : null;
    const routinesFact = facts.routines;
    const routinesValue = routinesFact?.status === 'read' ? routinesFact.value : null;
    const pendingPinned = routinesValue?.pendingPinned ?? [];
    const binNight = routinesValue?.binNight ?? null;
    const routinesStatus: BriefingSectionStatus = !routinesFact
        ? 'empty'
        : routinesFact.status === 'read'
            ? (pendingPinned.length > 0 || binNight !== null ? 'ok' : 'empty')
            : routinesFact.status;

    const sections: Omit<MorningBriefing, 'summary' | 'push' | 'dismissedToday' | 'generatedAt' | 'timeZone'> = {
        date: input.date,
        calendar: { status: statusOf(facts.calendar, (list) => list.length > 0), events: events.slice(0, LIST_CAP), more: Math.max(0, events.length - LIST_CAP) },
        tasks: {
            status: statusOf(facts.tasks, (list) => list.length > 0),
            items: tasks.slice(0, LIST_CAP),
            dueToday: tasks.filter((task) => !task.overdue).length,
            overdue: tasks.filter((task) => task.overdue).length,
            more: Math.max(0, tasks.length - LIST_CAP),
        },
        pantry: { status: statusOf(facts.pantry, (list) => list.length > 0), items: pantry.slice(0, LIST_CAP), more: Math.max(0, pantry.length - LIST_CAP) },
        // Read without a day for today (the forecast had moved on): nothing to show.
        weather: { status: facts.weather.status === 'read' && !weather ? 'unavailable' : statusOf(facts.weather, () => true), today: weather },
        beachDay: {
            status: statusOf(facts.beachDay, (value) => value.next !== null),
            next: beach?.next ?? null,
            todayIsOver: beach?.todayIsOver ?? false,
        },
        routines: {
            status: routinesStatus,
            pendingPinned: pendingPinned.slice(0, LIST_CAP),
            pendingCount: pendingPinned.length,
            overdueCount: pendingPinned.filter((item) => item.overdue).length,
            more: Math.max(0, pendingPinned.length - LIST_CAP),
            binNight,
        },
    };
    const summary = input.summary ?? { text: plainSummary(sections, input.units), source: 'plain' as const, ai: 'off' as const };
    return {
        ...sections,
        timeZone: input.timeZone,
        generatedAt: input.generatedAt,
        summary,
        push: pushText(sections, input.units, summary),
        dismissedToday: input.dismissedToday,
    };
};

// ─── Reading each part ───────────────────────────────────────────────────────

export interface ReadContext {
    familyId: string;
    /** Today at home, YYYY-MM-DD. */
    today: string;
    now: Date;
    /** Plain SELECTs: Cast a Spell passes its read-only handle. */
    run: QueryFn;
}

const naive = (value: unknown): string => String(value ?? '').replace(' ', 'T').slice(0, 16);

const personOf = (member: { name?: unknown; color?: unknown }) => ({
    name: String(member.name ?? ''),
    color: typeof member.color === 'string' ? member.color : null,
});

export const readCalendar = async (context: ReadContext): Promise<BriefingEvent[]> => {
    const { today } = context;
    const rows = await listAppointments(context.familyId, `${today}T00:00:00`, `${today}T23:59:59`);
    const dayStart = `${today}T00:00`;
    return rows
        .map((row): BriefingEvent => {
            const start = naive(row.start_time);
            const end = row.end_time ? naive(row.end_time) : null;
            return {
                id: String(row.id),
                title: String(row.title ?? '').trim() || '—',
                start,
                end,
                // An event that began before today is part of the day, not at a time in it.
                allDay: Boolean(row.is_all_day) || start.slice(0, 10) < today,
                location: typeof row.location === 'string' && row.location.trim() ? row.location.trim() : null,
                people: Array.isArray(row.family_members_data) ? row.family_members_data.map(personOf) : [],
                birthday: row.kind === 'birthday',
            };
        })
        // Over by the time today began (yesterday's event that ends at midnight).
        .filter((event) => !(event.start < dayStart && event.end !== null && event.end <= dayStart))
        .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
};

const PRIORITY: Record<string, BriefingTask['priority']> = { Haute: 'high', Moyenne: 'medium', Basse: 'low' };
const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };

export const readTasks = async (context: ReadContext): Promise<BriefingTask[]> => {
    const [tasks, members] = await Promise.all([
        context.run(
            `SELECT id, title, to_char(due_date, 'YYYY-MM-DD') AS due_day, priority, assigned_to
             FROM tasks
             WHERE user_id = $1 AND is_completed = false AND due_date IS NOT NULL AND due_date::date <= $2::date
             ORDER BY due_date ASC, created_at DESC LIMIT 200`,
            [context.familyId, context.today],
        ),
        context.run('SELECT id, name FROM family_members WHERE user_id = $1', [context.familyId]),
    ]);
    const names = new Map((members.rows as Array<{ id: string; name: string }>).map((row) => [String(row.id), row.name]));
    return (tasks.rows as Array<{ id: string; title: string; due_day: string; priority: string | null; assigned_to: unknown }>)
        .map((row): BriefingTask => ({
            id: String(row.id),
            title: String(row.title ?? '').trim() || '—',
            dueDate: row.due_day,
            overdue: row.due_day < context.today,
            priority: (row.priority && PRIORITY[row.priority]) || null,
            people: (Array.isArray(row.assigned_to) ? row.assigned_to : [])
                .map((id: unknown) => names.get(String(id)))
                .filter((name): name is string => Boolean(name)),
        }))
        // Overdue first (the oldest first), then today's by priority.
        .sort((a, b) => Number(b.overdue) - Number(a.overdue)
            || (a.overdue ? a.dueDate.localeCompare(b.dueDate) : 0)
            || (PRIORITY_RANK[a.priority ?? ''] ?? 3) - (PRIORITY_RANK[b.priority ?? ''] ?? 3)
            || a.title.localeCompare(b.title));
};

const numberOrNull = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
};

const daysFrom = (from: string, to: string): number => {
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
};

export const readPantry = async (context: ReadContext): Promise<BriefingPantryItem[]> => {
    const result = await context.run(
        `SELECT id, name, quantity, unit, location, to_char(expires_on, 'YYYY-MM-DD') AS expires_on
         FROM pantry_items
         WHERE user_id = $1 AND expires_on BETWEEN $2::date AND $3::date AND (quantity IS NULL OR quantity > 0)
         ORDER BY expires_on, LOWER(name) LIMIT 200`,
        [context.familyId, context.today, addDays(context.today, PANTRY_DAYS_AHEAD)],
    );
    return (result.rows as Array<{ id: string; name: string; quantity: unknown; unit: string | null; location: string | null; expires_on: string }>)
        .map((row) => ({
            id: String(row.id),
            name: String(row.name ?? '').trim() || '—',
            expiresOn: row.expires_on,
            daysLeft: Math.min(PANTRY_DAYS_AHEAD, Math.max(0, daysFrom(context.today, row.expires_on))),
            quantity: numberOrNull(row.quantity),
            unit: row.unit || null,
            location: row.location || null,
        }));
};

/** Today at home from the forecast; null when the forecast has no day for it. */
export const readWeather = async (context: ReadContext): Promise<BriefingWeather | null> => {
    const forecast = await homeForecast(context.familyId, context.now);
    if (forecast.status !== 'ok') throw new Error('forecast unavailable');
    const day = forecast.days.find((entry) => entry.date === context.today);
    if (!day) return null;
    return {
        date: day.date,
        sky: skyOf(day.weatherCode),
        weatherCode: day.weatherCode,
        tempMaxC: day.tempMaxC,
        tempMinC: day.tempMinC,
        rainChancePct: day.rainChancePct,
        rainMm: day.rainMm,
        windMaxKmh: day.windMaxKmh,
        windGustKmh: day.windGustKmh,
        windDirectionDeg: day.windDirectionDeg,
        uvIndexMax: day.uvIndexMax,
    };
};

const SHELTERED = new Set(['sheltered', 'calm']);

/** The best favourite out of the wind that day: ranked best first, so the first sheltered one that is not a poor day. */
export const topShelteredBeach = (beaches: readonly RankedBeach[]): BriefingBeach | null => {
    const sheltered = beaches.filter((entry) => entry.shelter !== null && SHELTERED.has(entry.shelter));
    const best = sheltered.find((entry) => entry.verdict?.level !== 'poor') ?? sheltered[0];
    if (!best || !best.shelter) return null;
    return {
        id: best.beach.id,
        name: best.beach.name,
        region: best.beach.region,
        shelter: best.shelter,
        verdict: best.verdict?.level ?? null,
        crowd: best.crowd,
    };
};

export const readBeachDay = async (context: ReadContext): Promise<{ next: BriefingBeachDay | null; todayIsOver: boolean }> => {
    const overview = await beachDayOverview(context.familyId, context.now);
    if (overview.forecastStatus !== 'ok') throw new Error('forecast unavailable');
    const assessment = overview.nextDay;
    if (!assessment) return { next: null, todayIsOver: overview.todayIsOver };
    const beaches = overview.next?.beaches ?? [];
    return {
        todayIsOver: overview.todayIsOver,
        next: {
            date: assessment.day.date,
            tempMaxC: assessment.day.tempMaxC,
            rainChancePct: assessment.day.rainChancePct,
            windMaxKmh: assessment.day.windMaxKmh,
            uvIndexMax: assessment.day.uvIndexMax,
            waterQuality: assessment.waterQuality,
            beach: topShelteredBeach(beaches),
            favourites: beaches.length || overview.today.beaches.length,
        },
    };
};

const withTimeout = <T>(work: Promise<T>, ms: number): Promise<T> => new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
    timer.unref?.();
    work.then(
        (value) => { clearTimeout(timer); resolve(value); },
        (error) => { clearTimeout(timer); reject(error); },
    );
});

/** One part: off when left out, unavailable when it fails or takes too long, read otherwise. Never throws. */
export const gather = async <T>(name: string, included: boolean, read: () => Promise<T>, timeoutMs = SECTION_TIMEOUT_MS): Promise<Gathered<T>> => {
    if (!included) return { status: 'off' };
    try {
        return { status: 'read', value: await withTimeout(Promise.resolve().then(read), timeoutMs) };
    } catch (error) {
        logger.warn('briefing.section_unavailable', { section: name, error: error instanceof Error ? error.message : String(error) });
        return { status: 'unavailable' };
    }
};

export const readRoutines = async (context: ReadContext): Promise<{ pendingPinned: BriefingRoutineItem[]; binNight: BriefingBinNight | null }> => {
    const overview = await loadRoutinesOverview(context.familyId, { now: context.now, run: context.run });
    return extractBriefingRoutines(overview);
};

export interface Readers {
    calendar: (context: ReadContext) => Promise<BriefingEvent[]>;
    tasks: (context: ReadContext) => Promise<BriefingTask[]>;
    pantry: (context: ReadContext) => Promise<BriefingPantryItem[]>;
    weather: (context: ReadContext) => Promise<BriefingWeather | null>;
    beachDay: (context: ReadContext) => Promise<{ next: BriefingBeachDay | null; todayIsOver: boolean }>;
    routines?: (context: ReadContext) => Promise<{ pendingPinned: BriefingRoutineItem[]; binNight: BriefingBinNight | null }>;
}

export const READERS: Readers = {
    calendar: readCalendar,
    tasks: readTasks,
    pantry: readPantry,
    weather: readWeather,
    beachDay: readBeachDay,
    routines: readRoutines,
};

/** Every part the household asked for, read at once. */
export const gatherFacts = async (
    context: ReadContext,
    settings: Pick<MorningBriefingSettings, 'includeCalendar' | 'includeTasks' | 'includePantry' | 'includeWeather' | 'includeBeachDay'>,
    options: { pantryModuleOn?: boolean; readers?: Partial<Readers>; timeoutMs?: number } = {},
): Promise<BriefingFacts> => {
    const readers = { ...READERS, ...options.readers };
    const timeout = options.timeoutMs ?? SECTION_TIMEOUT_MS;
    const readRoutinesFn = readers.routines ?? readRoutines;
    const [calendar, tasks, pantry, weather, beachDay, routines] = await Promise.all([
        gather('calendar', settings.includeCalendar, () => readers.calendar(context), timeout),
        gather('tasks', settings.includeTasks, () => readers.tasks(context), timeout),
        gather('pantry', settings.includePantry && options.pantryModuleOn !== false, () => readers.pantry(context), timeout),
        gather('weather', settings.includeWeather, () => readers.weather(context), timeout),
        gather('beachDay', settings.includeBeachDay, () => readers.beachDay(context), timeout),
        gather('routines', true, () => readRoutinesFn(context), timeout),
    ]);
    return { calendar, tasks, pantry, weather, beachDay, routines };
};

export interface BuildOptions {
    now?: Date;
    /** The database handle for the briefing's own reads (Cast a Spell: read-only). */
    run?: QueryFn;
    readers?: Partial<Readers>;
    /** Replaces the plain summary (Gemini's), given the plain briefing. */
    summarise?: (briefing: MorningBriefing, units: HouseholdUnits, settings: MorningBriefingSettings) => Promise<BriefingSummary>;
}

export interface BuiltBriefing {
    briefing: MorningBriefing;
    settings: MorningBriefingSettings;
    units: HouseholdUnits;
}

/** Today's briefing for a family, with its settings. Never fails for one part that cannot be read. */
export const buildBriefing = async (familyId: string, options: BuildOptions = {}): Promise<BuiltBriefing> => {
    const now = options.now ?? new Date();
    const run = options.run ?? query;
    const loaded = await loadBriefingSettings(familyId, run);
    const { settings } = loaded;
    const today = dayInZone(now, settings.timeZone);
    const units = parseHouseholdPreferences(loaded.householdPrefs).units;
    const facts = await gatherFacts(
        { familyId, today, now, run },
        settings,
        { pantryModuleOn: !parseDisabledModules(loaded.disabledModules).includes('pantry'), readers: options.readers },
    );
    const base: AssembleInput = {
        date: today,
        timeZone: settings.timeZone,
        generatedAt: now.toISOString(),
        units,
        facts,
        dismissedToday: loaded.dismissedDate === today,
    };
    const plain = assembleBriefing(base);
    if (!options.summarise) return { briefing: plain, settings, units };
    let summary: BriefingSummary;
    try {
        summary = await options.summarise(plain, units, settings);
    } catch (error) {
        logger.warn('briefing.summary_failed', { error: error instanceof Error ? error.message : String(error) });
        summary = { ...plain.summary, ai: 'unavailable' };
    }
    return { briefing: summary === plain.summary ? plain : assembleBriefing({ ...base, summary }), settings, units };
};
