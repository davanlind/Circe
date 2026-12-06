// Circe Daily Routines, Pet Care & Bin Night Tracker: PostgreSQL queries and
// transactional mutations. Reads use plain SELECTs with `QueryFn` so Morning
// Briefing & Cast a Spell can share `loadRoutinesOverview` safely.

import type {
    BinCadence,
    BinLidColor,
    RoutineCategory,
    RoutineIcon,
    RoutinePresetKey,
    RoutineScheduleType,
    RoutineSlotKey,
    RoutinesOverview,
} from '@openfamily/shared';
import { query as defaultQuery, withTransaction, type QueryFn } from '../../db';
import { addDays } from '../../lib/timeZone';
import {
    assembleRoutinesOverview,
    localClockOf,
    resolveHouseholdTimeZone,
    type BinLogRow,
    type BinScheduleRow,
    type RoutineLogRow,
    type RoutineRow,
} from './schedule';
import {
    MAX_ACTIVE_BINS,
    MAX_ACTIVE_ROUTINES,
    STARTER_ROUTINE_PRESETS,
    buildStarterBinPresets,
} from './schemas';

export const loadFamilyTimeZone = async (
    familyId: string,
    run: QueryFn = defaultQuery,
): Promise<string> => {
    const result = await run('SELECT timezone FROM users WHERE id = $1', [familyId]);
    return resolveHouseholdTimeZone((result.rows[0] as { timezone?: unknown } | undefined)?.timezone);
};

const ACTOR_JOIN_SQL = `
    LEFT JOIN users u ON u.id = l.completed_by_user_id
    LEFT JOIN LATERAL (
        SELECT avatar_url, color
        FROM family_members
        WHERE user_id = l.user_id
          AND linked_user_id = l.completed_by_user_id
        ORDER BY created_at ASC
        LIMIT 1
    ) fm ON TRUE`;

/** Loads the complete routines + bin night overview for `familyId`. Pure SELECTs. */
export const loadRoutinesOverview = async (
    familyId: string,
    options: { now?: Date; includeArchived?: boolean; run?: QueryFn } = {},
): Promise<RoutinesOverview> => {
    const now = options.now ?? new Date();
    const run = options.run ?? defaultQuery;
    const timeZone = await loadFamilyTimeZone(familyId, run);
    const { localDate } = localClockOf(now, timeZone);

    // 14 days back covers the 7-day history strip plus an ISO-week boundary.
    const logFrom = addDays(localDate, -14);
    const binLogFrom = addDays(localDate, -1);
    const binLogTo = addDays(localDate, 15);

    const [routinesRes, routineLogsRes, binsRes, binLogsRes] = await Promise.all([
        run(
            `SELECT id, name, category, icon, schedule_type, weekly_weekday,
                    due_by_time, due_by_time_pm, pin_to_kiosk, sort_order, archived
             FROM circe_routines
             WHERE user_id = $1
             ORDER BY archived ASC, sort_order ASC, created_at ASC`,
            [familyId],
        ),
        run(
            `SELECT l.id, l.routine_id, l.slot_key, to_char(l.local_date, 'YYYY-MM-DD') AS local_date,
                    l.completed_by_user_id, l.completed_at,
                    u.name AS actor_name,
                    fm.color AS actor_color,
                    COALESCE(fm.avatar_url, u.avatar_url) AS actor_avatar
             FROM circe_routine_logs l
             ${ACTOR_JOIN_SQL}
             WHERE l.user_id = $1 AND l.local_date >= $2::date`,
            [familyId, logFrom],
        ),
        run(
            `SELECT id, name, lid_color, collection_weekday, cadence,
                    to_char(anchor_date, 'YYYY-MM-DD') AS anchor_date, sort_order, archived
             FROM circe_bin_schedules
             WHERE user_id = $1
             ORDER BY archived ASC, sort_order ASC, created_at ASC`,
            [familyId],
        ),
        run(
            `SELECT l.id, to_char(l.collection_date, 'YYYY-MM-DD') AS collection_date,
                    l.completed_by_user_id, l.completed_at,
                    u.name AS actor_name,
                    fm.color AS actor_color,
                    COALESCE(fm.avatar_url, u.avatar_url) AS actor_avatar
             FROM circe_bin_logs l
             ${ACTOR_JOIN_SQL}
             WHERE l.user_id = $1 AND l.collection_date BETWEEN $2::date AND $3::date`,
            [familyId, binLogFrom, binLogTo],
        ),
    ]);

    return assembleRoutinesOverview({
        now,
        timeZone,
        routineRows: routinesRes.rows as RoutineRow[],
        routineLogRows: routineLogsRes.rows as RoutineLogRow[],
        binRows: binsRes.rows as BinScheduleRow[],
        binLogRows: binLogsRes.rows as BinLogRow[],
        includeArchived: options.includeArchived,
    });
};

export interface CreateRoutineInput {
    name: string;
    category: RoutineCategory;
    icon: RoutineIcon;
    scheduleType: RoutineScheduleType;
    weeklyWeekday: number | null;
    dueByTime: string | null;
    dueByTimePm: string | null;
    pinToKiosk: boolean;
}

export const createRoutine = async (
    familyId: string,
    actorId: string | undefined,
    input: CreateRoutineInput,
): Promise<{ ok: true; id: string } | { ok: false; error: 'too_many_routines' }> => {
    const countRes = await defaultQuery(
        'SELECT COUNT(*)::int AS n FROM circe_routines WHERE user_id = $1 AND archived = false',
        [familyId],
    );
    const activeCount = Number((countRes.rows[0] as { n?: number } | undefined)?.n ?? 0);
    if (activeCount >= MAX_ACTIVE_ROUTINES) {
        return { ok: false, error: 'too_many_routines' };
    }
    const maxRes = await defaultQuery(
        'SELECT COALESCE(MAX(sort_order), -1)::int AS max_order FROM circe_routines WHERE user_id = $1',
        [familyId],
    );
    const nextOrder = Number((maxRes.rows[0] as { max_order?: number } | undefined)?.max_order ?? -1) + 1;

    const inserted = await defaultQuery(
        `INSERT INTO circe_routines
            (user_id, name, category, icon, schedule_type, weekly_weekday, due_by_time, due_by_time_pm, pin_to_kiosk, sort_order, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id`,
        [
            familyId,
            input.name,
            input.category,
            input.icon,
            input.scheduleType,
            input.scheduleType === 'weekly' ? input.weeklyWeekday : null,
            input.dueByTime,
            input.scheduleType === 'twice_daily' ? input.dueByTimePm : null,
            input.pinToKiosk,
            nextOrder,
            actorId ?? null,
        ],
    );
    return { ok: true, id: String(inserted.rows[0].id) };
};

export const findRoutine = async (
    familyId: string,
    routineId: string,
    run: QueryFn = defaultQuery,
): Promise<RoutineRow | null> => {
    const res = await run(
        `SELECT id, name, category, icon, schedule_type, weekly_weekday,
                due_by_time, due_by_time_pm, pin_to_kiosk, sort_order, archived
         FROM circe_routines WHERE id = $1 AND user_id = $2`,
        [routineId, familyId],
    );
    return (res.rows[0] as RoutineRow | undefined) ?? null;
};

export const updateRoutine = async (
    familyId: string,
    routineId: string,
    patch: Partial<CreateRoutineInput> & { archived?: boolean; sortOrder?: number },
): Promise<boolean> => {
    const current = await findRoutine(familyId, routineId);
    if (!current) return false;

    const scheduleType = patch.scheduleType ?? current.schedule_type;
    const weeklyWeekday = scheduleType === 'weekly'
        ? (patch.weeklyWeekday !== undefined ? patch.weeklyWeekday : current.weekly_weekday)
        : null;
    const dueByTime = patch.dueByTime !== undefined ? patch.dueByTime : current.due_by_time;
    const dueByTimePm = scheduleType === 'twice_daily'
        ? (patch.dueByTimePm !== undefined ? patch.dueByTimePm : current.due_by_time_pm)
        : null;

    const updated = await defaultQuery(
        `UPDATE circe_routines
         SET name = $3,
             category = $4,
             icon = $5,
             schedule_type = $6,
             weekly_weekday = $7,
             due_by_time = $8,
             due_by_time_pm = $9,
             pin_to_kiosk = $10,
             archived = $11,
             sort_order = $12,
             updated_at = now()
         WHERE id = $1 AND user_id = $2
         RETURNING id`,
        [
            routineId,
            familyId,
            patch.name ?? current.name,
            patch.category ?? current.category,
            patch.icon ?? current.icon,
            scheduleType,
            weeklyWeekday,
            dueByTime,
            dueByTimePm,
            patch.pinToKiosk ?? current.pin_to_kiosk,
            patch.archived ?? current.archived,
            patch.sortOrder ?? current.sort_order,
        ],
    );
    return updated.rows.length > 0;
};

export const deleteRoutine = async (familyId: string, routineId: string): Promise<boolean> => {
    const res = await defaultQuery(
        'DELETE FROM circe_routines WHERE id = $1 AND user_id = $2 RETURNING id',
        [routineId, familyId],
    );
    return res.rows.length > 0;
};

export const reorderRoutines = async (
    familyId: string,
    ids: readonly string[],
    afterCommitBroadcast?: () => void,
): Promise<void> => {
    await withTransaction(async (tx) => {
        for (let index = 0; index < ids.length; index += 1) {
            await tx.query(
                'UPDATE circe_routines SET sort_order = $3, updated_at = now() WHERE id = $1 AND user_id = $2',
                [ids[index], familyId, index],
            );
        }
        if (afterCommitBroadcast) tx.afterCommit(afterCommitBroadcast);
    });
};

export const checkInRoutine = async (
    familyId: string,
    routineId: string,
    slotKey: RoutineSlotKey,
    localDate: string,
    actorId: string | undefined,
): Promise<{ alreadyCompleted: boolean }> => {
    const inserted = await defaultQuery(
        `INSERT INTO circe_routine_logs (user_id, routine_id, slot_key, local_date, completed_by_user_id)
         VALUES ($1, $2, $3, $4::date, $5)
         ON CONFLICT (routine_id, slot_key, local_date) DO NOTHING
         RETURNING id`,
        [familyId, routineId, slotKey, localDate, actorId ?? null],
    );
    return { alreadyCompleted: inserted.rows.length === 0 };
};

export const undoRoutineCheckIn = async (
    familyId: string,
    routineId: string,
    slotKey: RoutineSlotKey,
    localDate: string,
): Promise<{ removed: boolean }> => {
    const deleted = await defaultQuery(
        `DELETE FROM circe_routine_logs
         WHERE user_id = $1 AND routine_id = $2 AND slot_key = $3 AND local_date = $4::date
         RETURNING id`,
        [familyId, routineId, slotKey, localDate],
    );
    return { removed: deleted.rows.length > 0 };
};

export interface CreateBinInput {
    name: string;
    lidColor: BinLidColor;
    collectionWeekday: number;
    cadence: BinCadence;
    anchorDate: string | null;
}

export const createBinSchedule = async (
    familyId: string,
    actorId: string | undefined,
    input: CreateBinInput,
): Promise<{ ok: true; id: string } | { ok: false; error: 'too_many_bins' }> => {
    const countRes = await defaultQuery(
        'SELECT COUNT(*)::int AS n FROM circe_bin_schedules WHERE user_id = $1 AND archived = false',
        [familyId],
    );
    const activeCount = Number((countRes.rows[0] as { n?: number } | undefined)?.n ?? 0);
    if (activeCount >= MAX_ACTIVE_BINS) {
        return { ok: false, error: 'too_many_bins' };
    }
    const maxRes = await defaultQuery(
        'SELECT COALESCE(MAX(sort_order), -1)::int AS max_order FROM circe_bin_schedules WHERE user_id = $1',
        [familyId],
    );
    const nextOrder = Number((maxRes.rows[0] as { max_order?: number } | undefined)?.max_order ?? -1) + 1;

    const inserted = await defaultQuery(
        `INSERT INTO circe_bin_schedules
            (user_id, name, lid_color, collection_weekday, cadence, anchor_date, sort_order, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8)
         RETURNING id`,
        [
            familyId,
            input.name,
            input.lidColor,
            input.collectionWeekday,
            input.cadence,
            input.cadence === 'fortnightly' ? input.anchorDate : null,
            nextOrder,
            actorId ?? null,
        ],
    );
    return { ok: true, id: String(inserted.rows[0].id) };
};

export const findBinSchedule = async (
    familyId: string,
    binId: string,
    run: QueryFn = defaultQuery,
): Promise<BinScheduleRow | null> => {
    const res = await run(
        `SELECT id, name, lid_color, collection_weekday, cadence,
                to_char(anchor_date, 'YYYY-MM-DD') AS anchor_date, sort_order, archived
         FROM circe_bin_schedules WHERE id = $1 AND user_id = $2`,
        [binId, familyId],
    );
    return (res.rows[0] as BinScheduleRow | undefined) ?? null;
};

export const updateBinSchedule = async (
    familyId: string,
    binId: string,
    patch: Partial<CreateBinInput> & { archived?: boolean; sortOrder?: number },
): Promise<{ status: 'not_found' | 'anchor_required' | 'ok' }> => {
    const current = await findBinSchedule(familyId, binId);
    if (!current) return { status: 'not_found' };

    const cadence = patch.cadence ?? current.cadence;
    const anchorDate = cadence === 'fortnightly'
        ? (patch.anchorDate !== undefined ? patch.anchorDate : current.anchor_date)
        : null;
    if (cadence === 'fortnightly' && !anchorDate) {
        return { status: 'anchor_required' };
    }

    await defaultQuery(
        `UPDATE circe_bin_schedules
         SET name = $3,
             lid_color = $4,
             collection_weekday = $5,
             cadence = $6,
             anchor_date = $7::date,
             archived = $8,
             sort_order = $9,
             updated_at = now()
         WHERE id = $1 AND user_id = $2`,
        [
            binId,
            familyId,
            patch.name ?? current.name,
            patch.lidColor ?? current.lid_color,
            patch.collectionWeekday ?? current.collection_weekday,
            cadence,
            anchorDate,
            patch.archived ?? current.archived,
            patch.sortOrder ?? current.sort_order,
        ],
    );
    return { status: 'ok' };
};

export const deleteBinSchedule = async (familyId: string, binId: string): Promise<boolean> => {
    const res = await defaultQuery(
        'DELETE FROM circe_bin_schedules WHERE id = $1 AND user_id = $2 RETURNING id',
        [binId, familyId],
    );
    return res.rows.length > 0;
};

export const reorderBinSchedules = async (
    familyId: string,
    ids: readonly string[],
    afterCommitBroadcast?: () => void,
): Promise<void> => {
    await withTransaction(async (tx) => {
        for (let index = 0; index < ids.length; index += 1) {
            await tx.query(
                'UPDATE circe_bin_schedules SET sort_order = $3, updated_at = now() WHERE id = $1 AND user_id = $2',
                [ids[index], familyId, index],
            );
        }
        if (afterCommitBroadcast) tx.afterCommit(afterCommitBroadcast);
    });
};

export const toggleBinsOut = async (
    familyId: string,
    collectionDate: string,
    binsOut: boolean,
    actorId: string | undefined,
): Promise<{ changed: boolean }> => {
    if (binsOut) {
        const inserted = await defaultQuery(
            `INSERT INTO circe_bin_logs (user_id, collection_date, completed_by_user_id)
             VALUES ($1, $2::date, $3)
             ON CONFLICT (user_id, collection_date) DO NOTHING
             RETURNING id`,
            [familyId, collectionDate, actorId ?? null],
        );
        return { changed: inserted.rows.length > 0 };
    }
    const deleted = await defaultQuery(
        'DELETE FROM circe_bin_logs WHERE user_id = $1 AND collection_date = $2::date RETURNING id',
        [familyId, collectionDate],
    );
    return { changed: deleted.rows.length > 0 };
};

export const applyStarterPresets = async (
    familyId: string,
    actorId: string | undefined,
    presetKeys: readonly RoutinePresetKey[],
    options: { binCollectionWeekday?: number; recyclingThisWeek?: boolean; today: string },
    afterCommitBroadcast?: () => void,
): Promise<{ addedRoutines: number; addedBins: number }> => {
    return withTransaction(async (tx) => {
        const [existingRoutinesRes, existingBinsRes] = await Promise.all([
            tx.query(
                'SELECT LOWER(name) AS name, sort_order FROM circe_routines WHERE user_id = $1 AND archived = false',
                [familyId],
            ),
            tx.query(
                'SELECT LOWER(name) AS name, sort_order FROM circe_bin_schedules WHERE user_id = $1 AND archived = false',
                [familyId],
            ),
        ]);

        const existingRoutineNames = new Set(
            (existingRoutinesRes.rows as Array<{ name: string }>).map((r) => r.name.trim()),
        );
        let nextRoutineOrder = (existingRoutinesRes.rows as Array<{ sort_order: number }>)
            .reduce((max, r) => Math.max(max, Number(r.sort_order ?? 0)), -1) + 1;

        const existingBinNames = new Set(
            (existingBinsRes.rows as Array<{ name: string }>).map((b) => b.name.trim()),
        );
        let nextBinOrder = (existingBinsRes.rows as Array<{ sort_order: number }>)
            .reduce((max, b) => Math.max(max, Number(b.sort_order ?? 0)), -1) + 1;

        let addedRoutines = 0;
        let addedBins = 0;

        for (const key of presetKeys) {
            if (key === 'council_bins') {
                const bins = buildStarterBinPresets(
                    options.binCollectionWeekday ?? 2,
                    options.recyclingThisWeek ?? true,
                    options.today,
                );
                for (const bin of bins) {
                    if (existingBinNames.has(bin.name.toLowerCase())) continue;
                    if (existingBinNames.size >= MAX_ACTIVE_BINS) break;
                    await tx.query(
                        `INSERT INTO circe_bin_schedules
                            (user_id, name, lid_color, collection_weekday, cadence, anchor_date, sort_order, created_by)
                         VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8)`,
                        [
                            familyId,
                            bin.name,
                            bin.lidColor,
                            bin.collectionWeekday,
                            bin.cadence,
                            bin.anchorDate,
                            nextBinOrder++,
                            actorId ?? null,
                        ],
                    );
                    existingBinNames.add(bin.name.toLowerCase());
                    addedBins += 1;
                }
                continue;
            }

            const preset = STARTER_ROUTINE_PRESETS[key];
            if (!preset) continue;
            if (existingRoutineNames.has(preset.name.toLowerCase())) continue;
            if (existingRoutineNames.size >= MAX_ACTIVE_ROUTINES) break;

            await tx.query(
                `INSERT INTO circe_routines
                    (user_id, name, category, icon, schedule_type, weekly_weekday, due_by_time, due_by_time_pm, pin_to_kiosk, sort_order, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                [
                    familyId,
                    preset.name,
                    preset.category,
                    preset.icon,
                    preset.scheduleType,
                    preset.weeklyWeekday,
                    preset.dueByTime,
                    preset.dueByTimePm,
                    preset.pinToKiosk,
                    nextRoutineOrder++,
                    actorId ?? null,
                ],
            );
            existingRoutineNames.add(preset.name.toLowerCase());
            addedRoutines += 1;
        }

        if ((addedRoutines > 0 || addedBins > 0) && afterCommitBroadcast) {
            tx.afterCommit(afterCommitBroadcast);
        }
        return { addedRoutines, addedBins };
    });
};
