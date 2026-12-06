// Circe Daily Routines, Pet Care & Bin Night Tracker: pure date, timezone,
// slot-key, overdue, 7-day history, and fortnightly bin rotation logic.
// Zero database or network imports so every rule is fast and easy to test.

import type {
    BinCadence,
    BinLidColor,
    BinNightPhase,
    BinNightSummary,
    BinSchedule,
    BriefingBinNight,
    BriefingRoutineItem,
    RoutineActor,
    RoutineCategory,
    RoutineHistoryDay,
    RoutineIcon,
    RoutineItem,
    RoutineScheduleType,
    RoutineSlotKey,
    RoutineSlotState,
    RoutinesOverview,
    UpcomingBinCollection,
} from '@openfamily/shared';
import { noteAuthor } from '../../lib/sharedNotes';
import {
    addDays,
    canonicalTimeZone,
    dayInZone,
    isTimeZone,
    isoWeekdayOf,
    naiveInZone,
} from '../../lib/timeZone';

export const DEFAULT_HOUSEHOLD_TIME_ZONE = 'Australia/Melbourne';
export const BIN_COLLECTION_CUTOFF_HOUR = 12;
export const BIN_EVENING_START_HOUR = 16;
export const HISTORY_DAYS = 7;

export interface LocalClock {
    localDate: string;
    localTime: string;
    localHour: number;
    localMinute: number;
    isoWeekday: number;
}

export interface RoutineRow {
    id: string;
    name: string;
    category: RoutineCategory;
    icon: RoutineIcon;
    schedule_type: RoutineScheduleType;
    weekly_weekday: number | null;
    due_by_time: string | null;
    due_by_time_pm: string | null;
    pin_to_kiosk: boolean;
    sort_order: number;
    archived: boolean;
}

export interface RoutineLogRow {
    id: string;
    routine_id: string;
    slot_key: RoutineSlotKey;
    local_date: string;
    completed_by_user_id: string | null;
    completed_at: string | Date;
    actor_name: string | null;
    actor_color: string | null;
    actor_avatar: string | null;
}

export interface BinScheduleRow {
    id: string;
    name: string;
    lid_color: BinLidColor;
    collection_weekday: number;
    cadence: BinCadence;
    anchor_date: string | null;
    sort_order: number;
    archived: boolean;
}

export interface BinLogRow {
    id: string;
    collection_date: string;
    completed_by_user_id: string | null;
    completed_at: string | Date;
    actor_name: string | null;
    actor_color: string | null;
    actor_avatar: string | null;
}

/**
 * Resolves the household timezone strictly in order:
 * 1. Family's configured `users.timezone`
 * 2. Server's `process.env.TZ`
 * 3. `Australia/Melbourne`
 */
export const resolveHouseholdTimeZone = (
    stored: unknown,
    envTz: unknown = process.env.TZ,
): string => {
    if (isTimeZone(stored)) return canonicalTimeZone(stored);
    if (isTimeZone(envTz)) return canonicalTimeZone(envTz);
    return DEFAULT_HOUSEHOLD_TIME_ZONE;
};

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** Strict calendar YYYY-MM-DD validation (rejects e.g. 2026-02-30). */
export const isValidDay = (value: unknown): value is string => {
    if (typeof value !== 'string') return false;
    const match = DAY_PATTERN.exec(value);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const check = new Date(Date.UTC(year, month - 1, day));
    return (
        check.getUTCFullYear() === year
        && check.getUTCMonth() === month - 1
        && check.getUTCDate() === day
    );
};

/** Pure civil-date difference (to - from) in whole days, immune to DST. */
export const daysBetweenDays = (from: string, to: string): number => {
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / MS_PER_DAY);
};

/** Monday (ISO weekday 1) of the week containing `day`. */
export const weekStartMonday = (day: string): string => addDays(day, -(isoWeekdayOf(day) - 1));

/** Local date, HH:mm wall-clock time, and ISO weekday at `instant` in `timeZone`. */
export const localClockOf = (instant: Date, timeZone: string): LocalClock => {
    const wall = naiveInZone(instant, timeZone);
    const localDate = wall.slice(0, 10);
    const localTime = wall.slice(11, 16);
    return {
        localDate,
        localTime,
        localHour: Number(wall.slice(11, 13)),
        localMinute: Number(wall.slice(14, 16)),
        isoWeekday: isoWeekdayOf(localDate),
    };
};

const toDate = (value: string | Date): Date => (value instanceof Date ? value : new Date(value));

const isoOf = (value: string | Date | null | undefined): string | null => {
    if (!value) return null;
    const d = toDate(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const localTimeOfInstant = (value: string | Date | null | undefined, timeZone: string): string | null => {
    if (!value) return null;
    const d = toDate(value);
    if (Number.isNaN(d.getTime())) return null;
    return naiveInZone(d, timeZone).slice(11, 16);
};

const actorOf = (row: {
    completed_by_user_id: string | null;
    actor_name: string | null;
    actor_color: string | null;
    actor_avatar: string | null;
}): RoutineActor | null => {
    if (!row.completed_by_user_id) return null;
    return noteAuthor({
        id: row.completed_by_user_id,
        name: row.actor_name,
        color: row.actor_color,
        avatar: row.actor_avatar,
    });
};

export const slotsForSchedule = (scheduleType: RoutineScheduleType): readonly RoutineSlotKey[] => {
    switch (scheduleType) {
        case 'twice_daily':
            return ['am', 'pm'];
        case 'weekly':
            return ['weekly'];
        case 'daily':
            return ['daily'];
    }
};

/** Validates or defaults `slotKey` for a routine's schedule type. */
export const resolveSlotKey = (
    scheduleType: RoutineScheduleType,
    requested?: RoutineSlotKey,
): RoutineSlotKey | null => {
    if (scheduleType === 'daily') {
        return requested === undefined || requested === 'daily' ? 'daily' : null;
    }
    if (scheduleType === 'weekly') {
        return requested === undefined || requested === 'weekly' ? 'weekly' : null;
    }
    return requested === 'am' || requested === 'pm' ? requested : null;
};

/** Validates or defaults `localDate` (normalising weekly check-ins to ISO Monday). */
export const resolveTargetDate = (
    scheduleType: RoutineScheduleType,
    today: string,
    requested?: string,
): string | null => {
    if (requested === undefined) {
        return scheduleType === 'weekly' ? weekStartMonday(today) : today;
    }
    if (!isValidDay(requested)) return null;
    const delta = daysBetweenDays(today, requested);
    if (delta < -7 || delta > 1) return null;
    return scheduleType === 'weekly' ? weekStartMonday(requested) : requested;
};

/** Returns the due-by cutoffs for each slot of a routine. */
export const slotDueCutoffs = (
    scheduleType: RoutineScheduleType,
    dueByTime: string | null,
    dueByTimePm: string | null,
): { daily: string | null; am: string | null; pm: string | null; weekly: string | null } => {
    if (scheduleType === 'twice_daily') {
        const am = dueByTimePm
            ? dueByTime
            : (dueByTime && dueByTime < '12:00' ? dueByTime : null);
        const pm = dueByTimePm ?? (dueByTime && dueByTime >= '12:00' ? dueByTime : null);
        return { daily: null, am, pm, weekly: null };
    }
    if (scheduleType === 'weekly') {
        return { daily: null, am: null, pm: null, weekly: dueByTime };
    }
    return { daily: dueByTime, am: null, pm: null, weekly: null };
};

export const isSlotOverdue = (params: {
    completed: boolean;
    scheduleType: RoutineScheduleType;
    slotKey: RoutineSlotKey;
    dueByTime: string | null;
    dueByTimePm: string | null;
    weeklyWeekday: number | null;
    clock: LocalClock;
}): boolean => {
    if (params.completed) return false;
    const cutoffs = slotDueCutoffs(params.scheduleType, params.dueByTime, params.dueByTimePm);
    if (params.scheduleType === 'weekly') {
        if (params.weeklyWeekday !== null) {
            if (params.clock.isoWeekday > params.weeklyWeekday) return true;
            if (params.clock.isoWeekday < params.weeklyWeekday) return false;
            return cutoffs.weekly !== null && params.clock.localTime > cutoffs.weekly;
        }
        return params.clock.isoWeekday === 7 && cutoffs.weekly !== null && params.clock.localTime > cutoffs.weekly;
    }
    const cutoff = params.slotKey === 'am' ? cutoffs.am : params.slotKey === 'pm' ? cutoffs.pm : cutoffs.daily;
    return cutoff !== null && params.clock.localTime > cutoff;
};

/**
 * Pure civil-date check for whether a bin is collected on `day` (YYYY-MM-DD).
 * Fortnightly alternation compares Monday-aligned ISO weeks via Date.UTC, so
 * 23-hour spring-forward and 25-hour fall-back DST days never shift the week.
 */
export const isBinCollectedOn = (
    bin: { collectionWeekday: number; cadence: BinCadence; anchorDate: string | null },
    day: string,
): boolean => {
    if (!isValidDay(day)) return false;
    if (isoWeekdayOf(day) !== bin.collectionWeekday) return false;
    if (bin.cadence === 'weekly') return true;
    if (!bin.anchorDate || !isValidDay(bin.anchorDate)) return false;
    const weekDiff = Math.round(
        daysBetweenDays(weekStartMonday(bin.anchorDate), weekStartMonday(day)) / 7,
    );
    return ((weekDiff % 2) + 2) % 2 === 0;
};

/** First collection date on or after `fromDay` (searches 14 days). */
export const nextBinCollectionDate = (
    bin: { collectionWeekday: number; cadence: BinCadence; anchorDate: string | null },
    fromDay: string,
): string => {
    for (let offset = 0; offset < 14; offset += 1) {
        const candidate = addDays(fromDay, offset);
        if (isBinCollectedOn(bin, candidate)) return candidate;
    }
    return fromDay;
};

export const binNightPhaseOf = (
    daysUntilCollection: number,
    localHour: number,
): BinNightPhase => {
    if (daysUntilCollection <= 0) return 'collection_today';
    if (daysUntilCollection === 1) {
        return localHour >= BIN_EVENING_START_HOUR ? 'tonight_evening' : 'tonight';
    }
    if (daysUntilCollection === 2) return 'tomorrow_night';
    return 'upcoming';
};

export const buildBinNightSummaries = (
    binRows: readonly BinScheduleRow[],
    binLogRows: readonly BinLogRow[],
    clock: LocalClock,
    timeZone: string,
): {
    bins: BinSchedule[];
    binNight: BinNightSummary | null;
    followingBinNight: UpcomingBinCollection | null;
} => {
    const searchStart = clock.localHour < BIN_COLLECTION_CUTOFF_HOUR
        ? clock.localDate
        : addDays(clock.localDate, 1);

    const activeRows = [...binRows]
        .filter((row) => !row.archived)
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));

    const bins: BinSchedule[] = activeRows.map((row) => ({
        id: row.id,
        name: row.name,
        lidColor: row.lid_color,
        collectionWeekday: row.collection_weekday,
        cadence: row.cadence,
        anchorDate: row.anchor_date,
        sortOrder: row.sort_order,
        archived: row.archived,
        nextCollectionDate: nextBinCollectionDate(
            { collectionWeekday: row.collection_weekday, cadence: row.cadence, anchorDate: row.anchor_date },
            searchStart,
        ),
    }));

    if (bins.length === 0) {
        return { bins, binNight: null, followingBinNight: null };
    }

    const collectionDate = bins.reduce(
        (earliest, bin) => (bin.nextCollectionDate < earliest ? bin.nextCollectionDate : earliest),
        bins[0].nextCollectionDate,
    );
    const dueBins = bins.filter((bin) => isBinCollectedOn(bin, collectionDate));
    const putOutDate = addDays(collectionDate, -1);
    const daysUntilCollection = daysBetweenDays(clock.localDate, collectionDate);
    const daysUntilPutOut = daysBetweenDays(clock.localDate, putOutDate);
    const log = binLogRows.find((entry) => entry.collection_date === collectionDate) ?? null;

    const binNight: BinNightSummary = {
        collectionDate,
        putOutDate,
        collectionWeekday: isoWeekdayOf(collectionDate),
        daysUntilCollection,
        daysUntilPutOut,
        phase: binNightPhaseOf(daysUntilCollection, clock.localHour),
        bins: dueBins,
        binsOut: Boolean(log),
        completedAt: log ? isoOf(log.completed_at) : null,
        completedLocalTime: log ? localTimeOfInstant(log.completed_at, timeZone) : null,
        completedBy: log ? actorOf(log) : null,
    };

    let followingBinNight: UpcomingBinCollection | null = null;
    for (let offset = 1; offset <= 14; offset += 1) {
        const candidate = addDays(collectionDate, offset);
        const matching = bins.filter((bin) => isBinCollectedOn(bin, candidate));
        if (matching.length > 0) {
            followingBinNight = {
                collectionDate: candidate,
                putOutDate: addDays(candidate, -1),
                collectionWeekday: isoWeekdayOf(candidate),
                bins: matching,
            };
            break;
        }
    }

    return { bins, binNight, followingBinNight };
};

export const buildRoutineItem = (
    row: RoutineRow,
    logsForRoutine: readonly RoutineLogRow[],
    clock: LocalClock,
    timeZone: string,
): RoutineItem => {
    const slotKeys = slotsForSchedule(row.schedule_type);
    const currentTargetDate = row.schedule_type === 'weekly'
        ? weekStartMonday(clock.localDate)
        : clock.localDate;
    const cutoffs = slotDueCutoffs(row.schedule_type, row.due_by_time, row.due_by_time_pm);

    const slots: RoutineSlotState[] = slotKeys.map((slotKey) => {
        const match = logsForRoutine.find(
            (log) => log.slot_key === slotKey && log.local_date === currentTargetDate,
        );
        const completed = Boolean(match);
        const dueByTime = slotKey === 'am'
            ? cutoffs.am
            : slotKey === 'pm'
                ? cutoffs.pm
                : slotKey === 'weekly'
                    ? cutoffs.weekly
                    : cutoffs.daily;
        const overdue = isSlotOverdue({
            completed,
            scheduleType: row.schedule_type,
            slotKey,
            dueByTime: row.due_by_time,
            dueByTimePm: row.due_by_time_pm,
            weeklyWeekday: row.weekly_weekday,
            clock,
        });
        return {
            slotKey,
            localDate: currentTargetDate,
            completed,
            completedAt: match ? isoOf(match.completed_at) : null,
            completedLocalTime: match ? localTimeOfInstant(match.completed_at, timeZone) : null,
            completedBy: match ? actorOf(match) : null,
            dueByTime,
            overdue,
        };
    });

    const allDone = slots.every((slot) => slot.completed);
    const hasOverdue = slots.some((slot) => slot.overdue);

    const history: RoutineHistoryDay[] = [];
    for (let offset = -(HISTORY_DAYS - 1); offset <= 0; offset += 1) {
        const day = addDays(clock.localDate, offset);
        const isToday = day === clock.localDate;
        const weekday = isoWeekdayOf(day);

        if (row.schedule_type === 'daily') {
            const done = logsForRoutine.some((log) => log.slot_key === 'daily' && log.local_date === day);
            const status = done
                ? 'done'
                : isToday
                    ? (hasOverdue ? 'overdue' : 'pending')
                    : 'missed';
            history.push({ date: day, weekday, isToday, status, doneCount: done ? 1 : 0, expectedCount: 1 });
        } else if (row.schedule_type === 'twice_daily') {
            const amDone = logsForRoutine.some((log) => log.slot_key === 'am' && log.local_date === day);
            const pmDone = logsForRoutine.some((log) => log.slot_key === 'pm' && log.local_date === day);
            const doneCount = Number(amDone) + Number(pmDone);
            const status = doneCount === 2
                ? 'done'
                : doneCount === 1
                    ? 'partial'
                    : isToday
                        ? (hasOverdue ? 'overdue' : 'pending')
                        : 'missed';
            history.push({ date: day, weekday, isToday, status, doneCount, expectedCount: 2, amDone, pmDone });
        } else {
            const wStart = weekStartMonday(day);
            const weekLog = logsForRoutine.find((log) => log.slot_key === 'weekly' && log.local_date === wStart);
            if (weekLog) {
                const parsed = toDate(weekLog.completed_at);
                const doneDay = !Number.isNaN(parsed.getTime()) ? dayInZone(parsed, timeZone) : wStart;
                history.push({
                    date: day,
                    weekday,
                    isToday,
                    status: day === doneDay ? 'done' : 'covered',
                    doneCount: 1,
                    expectedCount: 1,
                });
            } else {
                const status = isToday
                    ? (hasOverdue ? 'overdue' : 'pending')
                    : 'missed';
                history.push({ date: day, weekday, isToday, status, doneCount: 0, expectedCount: 1 });
            }
        }
    }

    return {
        id: row.id,
        name: row.name,
        category: row.category,
        icon: row.icon,
        scheduleType: row.schedule_type,
        weeklyWeekday: row.weekly_weekday,
        dueByTime: row.due_by_time,
        dueByTimePm: row.due_by_time_pm,
        pinToKiosk: row.pin_to_kiosk,
        sortOrder: row.sort_order,
        archived: row.archived,
        slots,
        allDone,
        hasOverdue,
        history,
    };
};

export interface AssembleOverviewInput {
    now: Date;
    timeZone: string;
    routineRows: readonly RoutineRow[];
    routineLogRows: readonly RoutineLogRow[];
    binRows: readonly BinScheduleRow[];
    binLogRows: readonly BinLogRow[];
    includeArchived?: boolean;
}

/** Assembles the complete RoutinesOverview from raw DB rows in `timeZone`. */
export const assembleRoutinesOverview = (input: AssembleOverviewInput): RoutinesOverview => {
    const clock = localClockOf(input.now, input.timeZone);
    const logsByRoutine = new Map<string, RoutineLogRow[]>();
    for (const log of input.routineLogRows) {
        const list = logsByRoutine.get(log.routine_id);
        if (list) list.push(log);
        else logsByRoutine.set(log.routine_id, [log]);
    }

    const sortedRoutines = [...input.routineRows].sort(
        (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name),
    );
    const activeRows = sortedRoutines.filter((row) => !row.archived);
    const archivedRows = sortedRoutines.filter((row) => row.archived);

    const routines = activeRows.map((row) =>
        buildRoutineItem(row, logsByRoutine.get(row.id) ?? [], clock, input.timeZone),
    );
    const archivedRoutines = input.includeArchived
        ? archivedRows.map((row) => buildRoutineItem(row, logsByRoutine.get(row.id) ?? [], clock, input.timeZone))
        : undefined;

    const { bins, binNight, followingBinNight } = buildBinNightSummaries(
        input.binRows,
        input.binLogRows,
        clock,
        input.timeZone,
    );

    return {
        date: clock.localDate,
        localTime: clock.localTime,
        timeZone: input.timeZone,
        routines,
        archivedCount: archivedRows.length,
        ...(archivedRoutines !== undefined ? { archivedRoutines } : {}),
        bins,
        binNight,
        followingBinNight,
    };
};

const BRIEFING_BIN_PHASES = new Set<BinNightPhase>([
    'collection_today',
    'tonight_evening',
    'tonight',
    'tomorrow_night',
]);

/**
 * Extracts pending pinned routines and tonight/tomorrow/today bin night status
 * for the Morning Briefing aggregator. Bins 3+ days away stay out of the briefing.
 */
export const extractBriefingRoutines = (
    overview: RoutinesOverview,
): { pendingPinned: BriefingRoutineItem[]; binNight: BriefingBinNight | null } => {
    const pendingPinned: BriefingRoutineItem[] = [];
    for (const routine of overview.routines) {
        if (routine.archived || !routine.pinToKiosk) continue;
        for (const slot of routine.slots) {
            if (slot.completed) continue;
            pendingPinned.push({
                id: `${routine.id}:${slot.slotKey}`,
                routineId: routine.id,
                name: routine.name,
                category: routine.category,
                scheduleType: routine.scheduleType,
                slotKey: slot.slotKey,
                dueByTime: slot.dueByTime,
                overdue: slot.overdue,
            });
        }
    }
    pendingPinned.sort((a, b) => Number(b.overdue) - Number(a.overdue));

    const binNight: BriefingBinNight | null =
        overview.binNight && BRIEFING_BIN_PHASES.has(overview.binNight.phase)
            ? {
                collectionDate: overview.binNight.collectionDate,
                putOutDate: overview.binNight.putOutDate,
                phase: overview.binNight.phase,
                bins: overview.binNight.bins.map((bin) => ({
                    id: bin.id,
                    name: bin.name,
                    lidColor: bin.lidColor,
                })),
                binsOut: overview.binNight.binsOut,
            }
            : null;

    return { pendingPinned, binNight };
};
