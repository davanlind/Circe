import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
    BinCadence,
    BinLidColor,
    RoutineCategory,
    RoutineIcon,
    RoutineScheduleType,
    RoutineSlotKey,
} from '@openfamily/shared';

// Circe Daily Routines, Pet Care & Bin Night Tracker (database-free suite):
// - household timezone resolution and day-rollover (AEDT/AEST, Perth, NY, weekly Monday rollover)
// - twice-daily AM/PM slot keys, dual cutoffs, 7-day history status
// - fortnightly bin rotation math across Melbourne DST transitions
// - check-in / undo / bins-out idempotency, Zod validation, parent/child permissions, and WS broadcasts
// - circe/0009 migration & familyData.ts ownership-transfer completeness

const FAMILY_A = '11111111-1111-4111-8111-111111111111';
const FAMILY_B = '22222222-2222-4222-8222-222222222222';
const USER_D = '33333333-3333-4333-8333-333333333333';
const USER_M = '44444444-4444-4444-8444-444444444444';
const MELBOURNE = 'Australia/Melbourne';

interface DbRoutine {
    id: string;
    user_id: string;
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
    created_by: string | null;
}

interface DbRoutineLog {
    id: string;
    user_id: string;
    routine_id: string;
    slot_key: RoutineSlotKey;
    local_date: string;
    completed_by_user_id: string | null;
    completed_at: Date;
}

interface DbBin {
    id: string;
    user_id: string;
    name: string;
    lid_color: BinLidColor;
    collection_weekday: number;
    cadence: BinCadence;
    anchor_date: string | null;
    sort_order: number;
    archived: boolean;
    created_by: string | null;
}

interface DbBinLog {
    id: string;
    user_id: string;
    collection_date: string;
    completed_by_user_id: string | null;
    completed_at: Date;
}

const fakeDb = vi.hoisted(() => ({
    nextSeq: 1,
    now: new Date('2026-12-06T07:00:00Z'), // 18:00 AEDT in Melbourne
    users: new Map<string, { id: string; name: string; timezone: string | null; color: string | null }>(),
    routines: [] as DbRoutine[],
    routineLogs: [] as DbRoutineLog[],
    bins: [] as DbBin[],
    binLogs: [] as DbBinLog[],
}));

const makeUuid = (n: number): string =>
    `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;

vi.mock('pg', () => {
    const rows = (list: Array<Record<string, unknown>>) => ({ rows: list, rowCount: list.length });
    const answer = async (rawSql: string, params: unknown[] = []) => {
        const sql = rawSql.replace(/\s+/g, ' ').trim();
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return rows([]);

        if (/^SELECT timezone FROM users WHERE id = \$1$/.test(sql)) {
            const u = fakeDb.users.get(String(params[0]));
            return rows(u ? [{ timezone: u.timezone }] : []);
        }
        if (/^SELECT COUNT\(\*\)::int AS n FROM circe_routines/.test(sql)) {
            const n = fakeDb.routines.filter((r) => r.user_id === params[0] && !r.archived).length;
            return rows([{ n }]);
        }
        if (/^SELECT COALESCE\(MAX\(sort_order\), -1\)::int AS max_order FROM circe_routines/.test(sql)) {
            const items = fakeDb.routines.filter((r) => r.user_id === params[0]);
            const max = items.reduce((m, r) => Math.max(m, r.sort_order), -1);
            return rows([{ max_order: max }]);
        }
        if (/^SELECT LOWER\(name\) AS name, sort_order FROM circe_routines/.test(sql)) {
            return rows(
                fakeDb.routines
                    .filter((r) => r.user_id === params[0] && !r.archived)
                    .map((r) => ({ name: r.name.toLowerCase(), sort_order: r.sort_order })),
            );
        }
        if (/^SELECT .* FROM circe_routines WHERE user_id = \$1 ORDER BY/.test(sql)) {
            return rows(
                fakeDb.routines
                    .filter((r) => r.user_id === params[0])
                    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort_order - b.sort_order)
                    .map((r) => ({ ...r })),
            );
        }
        if (/^SELECT .* FROM circe_routines WHERE id = \$1 AND user_id = \$2$/.test(sql)) {
            const found = fakeDb.routines.find((r) => r.id === params[0] && r.user_id === params[1]);
            return rows(found ? [{ ...found }] : []);
        }
        if (/^INSERT INTO circe_routines /.test(sql)) {
            const id = makeUuid(fakeDb.nextSeq++);
            const row: DbRoutine = {
                id,
                user_id: String(params[0]),
                name: String(params[1]),
                category: params[2] as RoutineCategory,
                icon: params[3] as RoutineIcon,
                schedule_type: params[4] as RoutineScheduleType,
                weekly_weekday: params[5] as number | null,
                due_by_time: params[6] as string | null,
                due_by_time_pm: params[7] as string | null,
                pin_to_kiosk: Boolean(params[8]),
                sort_order: Number(params[9]),
                archived: false,
                created_by: params[10] as string | null,
            };
            fakeDb.routines.push(row);
            return rows([{ id }]);
        }
        if (/^UPDATE circe_routines SET sort_order = \$3/.test(sql)) {
            const found = fakeDb.routines.find((r) => r.id === params[0] && r.user_id === params[1]);
            if (found) found.sort_order = Number(params[2]);
            return rows([]);
        }
        if (/^UPDATE circe_routines SET name = \$3/.test(sql)) {
            const found = fakeDb.routines.find((r) => r.id === params[0] && r.user_id === params[1]);
            if (!found) return rows([]);
            found.name = String(params[2]);
            found.category = params[3] as RoutineCategory;
            found.icon = params[4] as RoutineIcon;
            found.schedule_type = params[5] as RoutineScheduleType;
            found.weekly_weekday = params[6] as number | null;
            found.due_by_time = params[7] as string | null;
            found.due_by_time_pm = params[8] as string | null;
            found.pin_to_kiosk = Boolean(params[9]);
            found.archived = Boolean(params[10]);
            found.sort_order = Number(params[11]);
            return rows([{ id: found.id }]);
        }
        if (/^DELETE FROM circe_routines WHERE id = \$1 AND user_id = \$2/.test(sql)) {
            const idx = fakeDb.routines.findIndex((r) => r.id === params[0] && r.user_id === params[1]);
            if (idx < 0) return rows([]);
            const [removed] = fakeDb.routines.splice(idx, 1);
            fakeDb.routineLogs = fakeDb.routineLogs.filter((l) => l.routine_id !== removed.id);
            return rows([{ id: removed.id }]);
        }

        if (/^SELECT l\.id, l\.routine_id, l\.slot_key/.test(sql)) {
            const [familyId, fromDate] = params as [string, string];
            return rows(
                fakeDb.routineLogs
                    .filter((l) => l.user_id === familyId && l.local_date >= fromDate)
                    .map((l) => {
                        const actor = l.completed_by_user_id ? fakeDb.users.get(l.completed_by_user_id) : null;
                        return {
                            ...l,
                            actor_name: actor?.name ?? null,
                            actor_color: actor?.color ?? null,
                            actor_avatar: null,
                        };
                    }),
            );
        }
        if (/^INSERT INTO circe_routine_logs /.test(sql)) {
            const [familyId, routineId, slotKey, localDate, actorId] = params as [string, string, RoutineSlotKey, string, string | null];
            const exists = fakeDb.routineLogs.some(
                (l) => l.routine_id === routineId && l.slot_key === slotKey && l.local_date === localDate,
            );
            if (exists) return rows([]);
            const id = makeUuid(fakeDb.nextSeq++);
            fakeDb.routineLogs.push({
                id,
                user_id: familyId,
                routine_id: routineId,
                slot_key: slotKey,
                local_date: localDate,
                completed_by_user_id: actorId,
                completed_at: new Date(fakeDb.now.getTime()),
            });
            return rows([{ id }]);
        }
        if (/^DELETE FROM circe_routine_logs /.test(sql)) {
            const [familyId, routineId, slotKey, localDate] = params as [string, string, RoutineSlotKey, string];
            const idx = fakeDb.routineLogs.findIndex(
                (l) => l.user_id === familyId && l.routine_id === routineId && l.slot_key === slotKey && l.local_date === localDate,
            );
            if (idx < 0) return rows([]);
            const [removed] = fakeDb.routineLogs.splice(idx, 1);
            return rows([{ id: removed.id }]);
        }

        if (/^SELECT COUNT\(\*\)::int AS n FROM circe_bin_schedules/.test(sql)) {
            const n = fakeDb.bins.filter((b) => b.user_id === params[0] && !b.archived).length;
            return rows([{ n }]);
        }
        if (/^SELECT COALESCE\(MAX\(sort_order\), -1\)::int AS max_order FROM circe_bin_schedules/.test(sql)) {
            const items = fakeDb.bins.filter((b) => b.user_id === params[0]);
            const max = items.reduce((m, b) => Math.max(m, b.sort_order), -1);
            return rows([{ max_order: max }]);
        }
        if (/^SELECT LOWER\(name\) AS name, sort_order FROM circe_bin_schedules/.test(sql)) {
            return rows(
                fakeDb.bins
                    .filter((b) => b.user_id === params[0] && !b.archived)
                    .map((b) => ({ name: b.name.toLowerCase(), sort_order: b.sort_order })),
            );
        }
        if (/^SELECT .* FROM circe_bin_schedules WHERE user_id = \$1 ORDER BY/.test(sql)) {
            return rows(
                fakeDb.bins
                    .filter((b) => b.user_id === params[0])
                    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort_order - b.sort_order)
                    .map((b) => ({ ...b })),
            );
        }
        if (/^SELECT .* FROM circe_bin_schedules WHERE id = \$1 AND user_id = \$2$/.test(sql)) {
            const found = fakeDb.bins.find((b) => b.id === params[0] && b.user_id === params[1]);
            return rows(found ? [{ ...found }] : []);
        }
        if (/^INSERT INTO circe_bin_schedules /.test(sql)) {
            const id = makeUuid(fakeDb.nextSeq++);
            fakeDb.bins.push({
                id,
                user_id: String(params[0]),
                name: String(params[1]),
                lid_color: params[2] as BinLidColor,
                collection_weekday: Number(params[3]),
                cadence: params[4] as BinCadence,
                anchor_date: params[5] as string | null,
                sort_order: Number(params[6]),
                archived: false,
                created_by: params[7] as string | null,
            });
            return rows([{ id }]);
        }
        if (/^UPDATE circe_bin_schedules SET sort_order = \$3/.test(sql)) {
            const found = fakeDb.bins.find((b) => b.id === params[0] && b.user_id === params[1]);
            if (found) found.sort_order = Number(params[2]);
            return rows([]);
        }
        if (/^UPDATE circe_bin_schedules SET name = \$3/.test(sql)) {
            const found = fakeDb.bins.find((b) => b.id === params[0] && b.user_id === params[1]);
            if (!found) return rows([]);
            found.name = String(params[2]);
            found.lid_color = params[3] as BinLidColor;
            found.collection_weekday = Number(params[4]);
            found.cadence = params[5] as BinCadence;
            found.anchor_date = params[6] as string | null;
            found.archived = Boolean(params[7]);
            found.sort_order = Number(params[8]);
            return rows([{ id: found.id }]);
        }
        if (/^DELETE FROM circe_bin_schedules WHERE id = \$1 AND user_id = \$2/.test(sql)) {
            const idx = fakeDb.bins.findIndex((b) => b.id === params[0] && b.user_id === params[1]);
            if (idx < 0) return rows([]);
            const [removed] = fakeDb.bins.splice(idx, 1);
            return rows([{ id: removed.id }]);
        }

        if (/^SELECT l\.id, to_char\(l\.collection_date/.test(sql)) {
            const [familyId, fromDate, toDate] = params as [string, string, string];
            return rows(
                fakeDb.binLogs
                    .filter((l) => l.user_id === familyId && l.collection_date >= fromDate && l.collection_date <= toDate)
                    .map((l) => {
                        const actor = l.completed_by_user_id ? fakeDb.users.get(l.completed_by_user_id) : null;
                        return {
                            ...l,
                            actor_name: actor?.name ?? null,
                            actor_color: actor?.color ?? null,
                            actor_avatar: null,
                        };
                    }),
            );
        }
        if (/^INSERT INTO circe_bin_logs /.test(sql)) {
            const [familyId, collectionDate, actorId] = params as [string, string, string | null];
            const exists = fakeDb.binLogs.some(
                (l) => l.user_id === familyId && l.collection_date === collectionDate,
            );
            if (exists) return rows([]);
            const id = makeUuid(fakeDb.nextSeq++);
            fakeDb.binLogs.push({
                id,
                user_id: familyId,
                collection_date: collectionDate,
                completed_by_user_id: actorId,
                completed_at: new Date(fakeDb.now.getTime()),
            });
            return rows([{ id }]);
        }
        if (/^DELETE FROM circe_bin_logs /.test(sql)) {
            const [familyId, collectionDate] = params as [string, string];
            const idx = fakeDb.binLogs.findIndex(
                (l) => l.user_id === familyId && l.collection_date === collectionDate,
            );
            if (idx < 0) return rows([]);
            const [removed] = fakeDb.binLogs.splice(idx, 1);
            return rows([{ id: removed.id }]);
        }

        return rows([]);
    };

    class Pool {
        on() { return this; }
        async query(text: string, params?: unknown[]) { return answer(text, params); }
        async connect() { return { query: answer, release: () => undefined }; }
        async end() { /* noop */ }
    }
    return { Pool, types: { setTypeParser: () => undefined }, default: { Pool } };
});

const sockets = vi.hoisted(() => ({ sent: [] as Array<{ familyId: string; entity: string; action: string }> }));
vi.mock('../src/lib/broadcaster', async (original) => ({
    ...(await original<typeof import('../src/lib/broadcaster')>()),
    broadcast: (familyId: string, msg: { entity: string; action: string }) => {
        sockets.sent.push({ familyId, entity: msg.entity, action: msg.action });
    },
}));

const auth = vi.hoisted(() => ({
    familyId: '11111111-1111-4111-8111-111111111111',
    actualUserId: '33333333-3333-4333-8333-333333333333',
    parent: true,
}));
vi.mock('../src/middleware/auth', async (original) => ({
    ...(await original<typeof import('../src/middleware/auth')>()),
    authMiddleware: (req: any, _res: any, next: () => void) => {
        req.userId = auth.familyId;
        req.actualUserId = auth.actualUserId;
        return next();
    },
    requireParent: (_req: any, res: any, next: () => void) =>
        (auth.parent ? next() : res.status(403).json({ success: false, error: 'Parent access required' })),
}));

import { ACCOUNT_REFERENCES, FAMILY_TABLES } from '../src/lib/familyData';
import { circeMigrations } from '../src/migrations/circe';
import routinesRoutes from '../src/routes/routines';
import {
    assembleRoutinesOverview,
    extractBriefingRoutines,
    isBinCollectedOn,
    nextBinCollectionDate,
    resolveHouseholdTimeZone,
    resolveSlotKey,
    resolveTargetDate,
    weekStartMonday,
    type BinLogRow,
    type BinScheduleRow,
    type RoutineLogRow,
    type RoutineRow,
} from '../src/services/routines/schedule';

const app = express().use(express.json()).use('/api/circe/routines', routinesRoutes);

beforeEach(() => {
    fakeDb.nextSeq = 1;
    fakeDb.now = new Date('2026-12-06T07:00:00Z');
    fakeDb.users.clear();
    fakeDb.users.set(FAMILY_A, { id: FAMILY_A, name: 'Dave', timezone: MELBOURNE, color: '#3B82F6' });
    fakeDb.users.set(USER_D, { id: USER_D, name: 'Dave', timezone: MELBOURNE, color: '#3B82F6' });
    fakeDb.users.set(USER_M, { id: USER_M, name: 'Sam', timezone: MELBOURNE, color: '#8E7CE0' });
    fakeDb.users.set(FAMILY_B, { id: FAMILY_B, name: 'Other', timezone: 'Australia/Perth', color: '#10B981' });
    fakeDb.routines = [];
    fakeDb.routineLogs = [];
    fakeDb.bins = [];
    fakeDb.binLogs = [];
    sockets.sent = [];
    auth.familyId = FAMILY_A;
    auth.actualUserId = USER_D;
    auth.parent = true;
});

// ─── 1. Timezone resolution & day rollover ───────────────────────────────────

describe('household timezone day-rollover', () => {
    const dailyRoutine: RoutineRow = {
        id: 'r-1',
        name: 'Feed Poppy',
        category: 'pet',
        icon: 'paw-print',
        schedule_type: 'daily',
        weekly_weekday: null,
        due_by_time: '08:00',
        due_by_time_pm: null,
        pin_to_kiosk: true,
        sort_order: 0,
        archived: false,
    };

    it('resolves household timezone precedence (users.timezone > TZ > Australia/Melbourne)', () => {
        expect(resolveHouseholdTimeZone('Australia/Perth', 'America/New_York')).toBe('Australia/Perth');
        expect(resolveHouseholdTimeZone('Not/AZone', 'Australia/Brisbane')).toBe('Australia/Brisbane');
        expect(resolveHouseholdTimeZone(null, 'invalid')).toBe('Australia/Melbourne');
        expect(resolveHouseholdTimeZone('australia/melbourne', null)).toBe('Australia/Melbourne');
    });

    it('rolls over daily check-ins strictly at midnight in Australia/Melbourne (AEDT UTC+11)', () => {
        // 2026-12-05T12:59:59Z = 2026-12-05 23:59:59 AEDT (still Dec 5)
        // 2026-12-05T13:00:00Z = 2026-12-06 00:00:00 AEDT (Dec 6)
        const logs: RoutineLogRow[] = [{
            id: 'l-1',
            routine_id: 'r-1',
            slot_key: 'daily',
            local_date: '2026-12-05',
            completed_by_user_id: USER_D,
            completed_at: new Date('2026-12-04T20:14:00Z'), // 07:14 AEDT on Dec 5
            actor_name: 'Dave',
            actor_color: '#3B82F6',
            actor_avatar: null,
        }];

        const beforeMidnight = assembleRoutinesOverview({
            now: new Date('2026-12-05T12:59:59Z'),
            timeZone: MELBOURNE,
            routineRows: [dailyRoutine],
            routineLogRows: logs,
            binRows: [],
            binLogRows: [],
        });
        expect(beforeMidnight.date).toBe('2026-12-05');
        expect(beforeMidnight.localTime).toBe('23:59');
        expect(beforeMidnight.routines[0].allDone).toBe(true);
        expect(beforeMidnight.routines[0].slots[0].completedLocalTime).toBe('07:14');
        expect(beforeMidnight.routines[0].history[6]).toMatchObject({ date: '2026-12-05', isToday: true, status: 'done' });

        const afterMidnight = assembleRoutinesOverview({
            now: new Date('2026-12-05T13:00:00Z'),
            timeZone: MELBOURNE,
            routineRows: [dailyRoutine],
            routineLogRows: logs,
            binRows: [],
            binLogRows: [],
        });
        expect(afterMidnight.date).toBe('2026-12-06');
        expect(afterMidnight.localTime).toBe('00:00');
        expect(afterMidnight.routines[0].allDone).toBe(false);
        expect(afterMidnight.routines[0].slots[0].completed).toBe(false);
        expect(afterMidnight.routines[0].slots[0].overdue).toBe(false);
        expect(afterMidnight.routines[0].history[5]).toMatchObject({ date: '2026-12-05', isToday: false, status: 'done' });
        expect(afterMidnight.routines[0].history[6]).toMatchObject({ date: '2026-12-06', isToday: true, status: 'pending' });
    });

    it('rolls over at midnight in AEST (UTC+10) and alternative timezones (Australia/Perth, America/New_York)', () => {
        // 2026-07-10T13:59:59Z = 23:59 AEST (Melbourne winter)
        const aestBefore = assembleRoutinesOverview({
            now: new Date('2026-07-10T13:59:59Z'),
            timeZone: MELBOURNE,
            routineRows: [],
            routineLogRows: [],
            binRows: [],
            binLogRows: [],
        });
        const aestAfter = assembleRoutinesOverview({
            now: new Date('2026-07-10T14:00:00Z'),
            timeZone: MELBOURNE,
            routineRows: [],
            routineLogRows: [],
            binRows: [],
            binLogRows: [],
        });
        expect(aestBefore.date).toBe('2026-07-10');
        expect(aestAfter.date).toBe('2026-07-11');

        // At 2026-12-05T15:30:00Z: Melbourne is Dec 6 (02:30), Perth (UTC+8) is Dec 5 (23:30), New York (UTC-5) is Dec 5 (10:30)
        const instant = new Date('2026-12-05T15:30:00Z');
        expect(assembleRoutinesOverview({ now: instant, timeZone: 'Australia/Perth', routineRows: [], routineLogRows: [], binRows: [], binLogRows: [] }).date).toBe('2026-12-05');
        expect(assembleRoutinesOverview({ now: instant, timeZone: 'America/New_York', routineRows: [], routineLogRows: [], binRows: [], binLogRows: [] }).date).toBe('2026-12-05');
        expect(assembleRoutinesOverview({ now: instant, timeZone: MELBOURNE, routineRows: [], routineLogRows: [], binRows: [], binLogRows: [] }).date).toBe('2026-12-06');
    });

    it('rolls weekly routines cleanly from Sunday 23:59 to Monday 00:00 in household TZ', () => {
        const weekly: RoutineRow = {
            ...dailyRoutine,
            id: 'r-w',
            name: 'Clean Filter',
            schedule_type: 'weekly',
            weekly_weekday: 7,
            due_by_time: '18:00',
        };
        // 2026-12-06 is Sunday; weekStartMonday is 2026-11-30
        const weekLogs: RoutineLogRow[] = [{
            id: 'lw-1',
            routine_id: 'r-w',
            slot_key: 'weekly',
            local_date: '2026-11-30',
            completed_by_user_id: USER_M,
            completed_at: new Date('2026-12-03T01:00:00Z'), // Thu Dec 3 12:00 AEDT
            actor_name: 'Sam',
            actor_color: '#8E7CE0',
            actor_avatar: null,
        }];

        const sundayNight = assembleRoutinesOverview({
            now: new Date('2026-12-06T12:59:00Z'), // Sun Dec 6 23:59 AEDT
            timeZone: MELBOURNE,
            routineRows: [weekly],
            routineLogRows: weekLogs,
            binRows: [],
            binLogRows: [],
        });
        expect(sundayNight.routines[0].allDone).toBe(true);
        expect(sundayNight.routines[0].history.find((h) => h.date === '2026-12-03')?.status).toBe('done');
        expect(sundayNight.routines[0].history.find((h) => h.date === '2026-12-06')?.status).toBe('covered');

        const mondayMorning = assembleRoutinesOverview({
            now: new Date('2026-12-06T13:01:00Z'), // Mon Dec 7 00:01 AEDT
            timeZone: MELBOURNE,
            routineRows: [weekly],
            routineLogRows: weekLogs,
            binRows: [],
            binLogRows: [],
        });
        expect(mondayMorning.date).toBe('2026-12-07');
        expect(mondayMorning.routines[0].allDone).toBe(false);
        expect(mondayMorning.routines[0].slots[0].localDate).toBe('2026-12-07');
    });

    it('highlights amber only strictly past dueByTime and clears overdue once completed', () => {
        // 2026-12-05T21:00:00Z = Dec 6 08:00 AEDT; 21:01Z = 08:01 AEDT
        const atCutoff = assembleRoutinesOverview({
            now: new Date('2026-12-05T21:00:00Z'),
            timeZone: MELBOURNE,
            routineRows: [dailyRoutine],
            routineLogRows: [],
            binRows: [],
            binLogRows: [],
        });
        expect(atCutoff.routines[0].hasOverdue).toBe(false);

        const pastCutoff = assembleRoutinesOverview({
            now: new Date('2026-12-05T21:01:00Z'),
            timeZone: MELBOURNE,
            routineRows: [dailyRoutine],
            routineLogRows: [],
            binRows: [],
            binLogRows: [],
        });
        expect(pastCutoff.routines[0].hasOverdue).toBe(true);
        expect(pastCutoff.routines[0].history[6].status).toBe('overdue');
    });
});

// ─── 2. Twice-daily AM/PM slots ──────────────────────────────────────────────

describe('twice-daily AM/PM slot keys', () => {
    const twiceDaily: RoutineRow = {
        id: 'r-2x',
        name: 'Pet Feed',
        category: 'pet',
        icon: 'paw-print',
        schedule_type: 'twice_daily',
        weekly_weekday: null,
        due_by_time: '08:30',
        due_by_time_pm: '18:30',
        pin_to_kiosk: true,
        sort_order: 0,
        archived: false,
    };

    it('tracks AM and PM independently with partial -> done history and dual cutoffs', () => {
        const amOnlyLog: RoutineLogRow[] = [{
            id: 'l-am',
            routine_id: 'r-2x',
            slot_key: 'am',
            local_date: '2026-12-06',
            completed_by_user_id: USER_D,
            completed_at: new Date('2026-12-05T20:10:00Z'), // 07:10 AEDT
            actor_name: 'Dave',
            actor_color: '#3B82F6',
            actor_avatar: null,
        }];

        // At 19:00 AEDT (08:00Z), AM is done, PM is past 18:30 -> overdue
        const partial = assembleRoutinesOverview({
            now: new Date('2026-12-06T08:00:00Z'),
            timeZone: MELBOURNE,
            routineRows: [twiceDaily],
            routineLogRows: amOnlyLog,
            binRows: [],
            binLogRows: [],
        });
        const r = partial.routines[0];
        expect(r.slots).toHaveLength(2);
        expect(r.slots[0]).toMatchObject({ slotKey: 'am', completed: true, overdue: false, completedLocalTime: '07:10' });
        expect(r.slots[1]).toMatchObject({ slotKey: 'pm', completed: false, overdue: true, dueByTime: '18:30' });
        expect(r.allDone).toBe(false);
        expect(r.hasOverdue).toBe(true);
        expect(r.history[6]).toMatchObject({ status: 'partial', doneCount: 1, expectedCount: 2, amDone: true, pmDone: false });

        // Complete PM too
        const bothDone = assembleRoutinesOverview({
            now: new Date('2026-12-06T08:05:00Z'),
            timeZone: MELBOURNE,
            routineRows: [twiceDaily],
            routineLogRows: [
                ...amOnlyLog,
                {
                    id: 'l-pm',
                    routine_id: 'r-2x',
                    slot_key: 'pm',
                    local_date: '2026-12-06',
                    completed_by_user_id: USER_M,
                    completed_at: new Date('2026-12-06T08:04:00Z'),
                    actor_name: 'Sam',
                    actor_color: '#8E7CE0',
                    actor_avatar: null,
                },
            ],
            binRows: [],
            binLogRows: [],
        });
        expect(bothDone.routines[0].allDone).toBe(true);
        expect(bothDone.routines[0].hasOverdue).toBe(false);
        expect(bothDone.routines[0].history[6]).toMatchObject({ status: 'done', doneCount: 2, amDone: true, pmDone: true });
    });

    it('resolves slot keys and rejects mismatched combinations', () => {
        expect(resolveSlotKey('daily', undefined)).toBe('daily');
        expect(resolveSlotKey('daily', 'daily')).toBe('daily');
        expect(resolveSlotKey('daily', 'am')).toBeNull();
        expect(resolveSlotKey('twice_daily', 'am')).toBe('am');
        expect(resolveSlotKey('twice_daily', 'pm')).toBe('pm');
        expect(resolveSlotKey('twice_daily', undefined)).toBeNull();
        expect(resolveSlotKey('twice_daily', 'daily')).toBeNull();
        expect(resolveSlotKey('weekly', undefined)).toBe('weekly');
        expect(resolveSlotKey('weekly', 'pm')).toBeNull();

        expect(resolveTargetDate('weekly', '2026-12-06')).toBe('2026-11-30');
        expect(weekStartMonday('2026-12-06')).toBe('2026-11-30');
        expect(resolveTargetDate('daily', '2026-12-06', '2026-02-30')).toBeNull();
        expect(resolveTargetDate('daily', '2026-12-06', '2026-11-01')).toBeNull();
    });

    it('treats a single evening dueByTime on twice_daily as the PM cutoff only', () => {
        const pmOnlyCutoff: RoutineRow = {
            ...twiceDaily,
            due_by_time: '18:00',
            due_by_time_pm: null,
        };
        // At 19:00 AEDT (08:00Z): AM has no cutoff (not overdue), PM is past 18:00 (overdue)
        const ov = assembleRoutinesOverview({
            now: new Date('2026-12-06T08:00:00Z'),
            timeZone: MELBOURNE,
            routineRows: [pmOnlyCutoff],
            routineLogRows: [],
            binRows: [],
            binLogRows: [],
        });
        expect(ov.routines[0].slots[0]).toMatchObject({ slotKey: 'am', dueByTime: null, overdue: false });
        expect(ov.routines[0].slots[1]).toMatchObject({ slotKey: 'pm', dueByTime: '18:00', overdue: true });
    });
});

// ─── 3. Fortnightly bin rotation & Melbourne DST ─────────────────────────────

describe('fortnightly bin rotation & DST transitions', () => {
    const landfill: BinScheduleRow = {
        id: 'b-red',
        name: 'Landfill',
        lid_color: 'red',
        collection_weekday: 2, // Tuesday
        cadence: 'weekly',
        anchor_date: null,
        sort_order: 0,
        archived: false,
    };
    const recycling: BinScheduleRow = {
        id: 'b-yel',
        name: 'Recycling',
        lid_color: 'yellow',
        collection_weekday: 2, // Tuesday
        cadence: 'fortnightly',
        anchor_date: '2026-03-31', // Tue before Apr 5 fall-back DST
        sort_order: 1,
        archived: false,
    };
    const green: BinScheduleRow = {
        id: 'b-grn',
        name: 'Green Waste',
        lid_color: 'green',
        collection_weekday: 2, // Tuesday
        cadence: 'fortnightly',
        anchor_date: '2026-04-07', // Alternating Tue
        sort_order: 2,
        archived: false,
    };

    it('alternates strictly across Melbourne autumn DST fall-back (2026-04-05, 25-hour day)', () => {
        expect(isBinCollectedOn({ collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-03-31' }, '2026-03-31')).toBe(true);
        expect(isBinCollectedOn({ collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-03-31' }, '2026-04-07')).toBe(false);
        expect(isBinCollectedOn({ collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-03-31' }, '2026-04-14')).toBe(true);
        expect(isBinCollectedOn({ collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-03-31' }, '2026-04-21')).toBe(false);
        // Also backwards before anchor
        expect(isBinCollectedOn({ collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-03-31' }, '2026-03-17')).toBe(true);
        expect(isBinCollectedOn({ collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-03-31' }, '2026-03-24')).toBe(false);

        // Evening before Apr 7 (Mon Apr 6 18:00 AEST = Apr 6 08:00Z): Landfill + Green Waste
        const beforeApr7 = assembleRoutinesOverview({
            now: new Date('2026-04-06T08:00:00Z'),
            timeZone: MELBOURNE,
            routineRows: [],
            routineLogRows: [],
            binRows: [landfill, recycling, green],
            binLogRows: [],
        });
        expect(beforeApr7.binNight?.collectionDate).toBe('2026-04-07');
        expect(beforeApr7.binNight?.phase).toBe('tonight_evening');
        expect(beforeApr7.binNight?.bins.map((b) => b.name)).toEqual(['Landfill', 'Green Waste']);
        expect(beforeApr7.followingBinNight?.collectionDate).toBe('2026-04-14');
        expect(beforeApr7.followingBinNight?.bins.map((b) => b.name)).toEqual(['Landfill', 'Recycling']);
    });

    it('alternates strictly across Melbourne spring DST spring-forward (2026-10-04, 23-hour day)', () => {
        const springRecycling: BinScheduleRow = {
            ...recycling,
            anchor_date: '2026-09-29', // Tue before Oct 4 spring-forward DST
        };
        expect(nextBinCollectionDate({ collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-09-29' }, '2026-10-05')).toBe('2026-10-13');
        const ov = assembleRoutinesOverview({
            now: new Date('2026-10-05T07:00:00Z'), // Mon Oct 5 18:00 AEDT
            timeZone: MELBOURNE,
            routineRows: [],
            routineLogRows: [],
            binRows: [landfill, springRecycling],
            binLogRows: [],
        });
        expect(ov.binNight?.collectionDate).toBe('2026-10-06');
        expect(ov.binNight?.bins.map((b) => b.name)).toEqual(['Landfill']);
        expect(ov.followingBinNight?.collectionDate).toBe('2026-10-13');
        expect(ov.followingBinNight?.bins.map((b) => b.name)).toEqual(['Landfill', 'Recycling']);
    });

    it('transitions phases: tomorrow_night -> tonight -> tonight_evening -> collection_today -> next week at noon', () => {
        const bins = [landfill];
        // Sun Dec 6 09:00 AEDT (Dec 5 22:00Z) -> Tue Dec 8 is 2 days away -> tomorrow_night
        expect(assembleRoutinesOverview({ now: new Date('2026-12-05T22:00:00Z'), timeZone: MELBOURNE, routineRows: [], routineLogRows: [], binRows: bins, binLogRows: [] }).binNight?.phase).toBe('tomorrow_night');
        // Mon Dec 7 09:00 AEDT (Dec 6 22:00Z) -> tonight
        expect(assembleRoutinesOverview({ now: new Date('2026-12-06T22:00:00Z'), timeZone: MELBOURNE, routineRows: [], routineLogRows: [], binRows: bins, binLogRows: [] }).binNight?.phase).toBe('tonight');
        // Mon Dec 7 16:00 AEDT (Dec 7 05:00Z) -> tonight_evening
        expect(assembleRoutinesOverview({ now: new Date('2026-12-07T05:00:00Z'), timeZone: MELBOURNE, routineRows: [], routineLogRows: [], binRows: bins, binLogRows: [] }).binNight?.phase).toBe('tonight_evening');
        // Tue Dec 8 08:00 AEDT (Dec 7 21:00Z) -> collection_today
        const morning = assembleRoutinesOverview({ now: new Date('2026-12-07T21:00:00Z'), timeZone: MELBOURNE, routineRows: [], routineLogRows: [], binRows: bins, binLogRows: [] }).binNight;
        expect(morning?.collectionDate).toBe('2026-12-08');
        expect(morning?.phase).toBe('collection_today');
        // Tue Dec 8 12:00 AEDT (Dec 8 01:00Z) -> advances to Tue Dec 15 (upcoming)
        const noon = assembleRoutinesOverview({ now: new Date('2026-12-08T01:00:00Z'), timeZone: MELBOURNE, routineRows: [], routineLogRows: [], binRows: bins, binLogRows: [] }).binNight;
        expect(noon?.collectionDate).toBe('2026-12-15');
        expect(noon?.phase).toBe('upcoming');
    });

    it('omits binNight from Morning Briefing when 3+ days away and includes it when tonight or tomorrow', () => {
        const far = assembleRoutinesOverview({
            now: new Date('2026-12-09T22:00:00Z'), // Thu Dec 10 AEDT -> Tue Dec 15 is 5 days away
            timeZone: MELBOURNE,
            routineRows: [],
            routineLogRows: [],
            binRows: [landfill],
            binLogRows: [],
        });
        expect(extractBriefingRoutines(far).binNight).toBeNull();

        const near = assembleRoutinesOverview({
            now: new Date('2026-12-06T22:00:00Z'), // Mon Dec 7 AEDT -> Tue Dec 8 is tomorrow
            timeZone: MELBOURNE,
            routineRows: [],
            routineLogRows: [],
            binRows: [landfill],
            binLogRows: [],
        });
        expect(extractBriefingRoutines(near).binNight?.phase).toBe('tonight');
    });

    it('handles ISO-week anchor alignment and bins on different collection weekdays', () => {
        // Anchor entered as Monday 2026-03-30 for a Tuesday fortnightly bin -> still alternates on 2026-03-31 / 2026-04-14
        expect(isBinCollectedOn({ collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-03-30' }, '2026-03-31')).toBe(true);
        expect(isBinCollectedOn({ collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-03-30' }, '2026-04-07')).toBe(false);
        expect(isBinCollectedOn({ collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-03-30' }, '2026-04-14')).toBe(true);

        // Two bins on different weekdays (Tuesday & Friday): Mon Dec 7 picks Tue Dec 8 first, Fri Dec 11 second
        const fridayBin: BinScheduleRow = {
            ...green,
            id: 'b-fri',
            name: 'Glass',
            lid_color: 'purple',
            collection_weekday: 5, // Friday
            cadence: 'weekly',
            anchor_date: null,
        };
        const ov = assembleRoutinesOverview({
            now: new Date('2026-12-06T22:00:00Z'), // Mon Dec 7 09:00 AEDT
            timeZone: MELBOURNE,
            routineRows: [],
            routineLogRows: [],
            binRows: [landfill, fridayBin],
            binLogRows: [],
        });
        expect(ov.binNight?.collectionDate).toBe('2026-12-08');
        expect(ov.binNight?.bins.map((b) => b.name)).toEqual(['Landfill']);
        expect(ov.followingBinNight?.collectionDate).toBe('2026-12-11');
        expect(ov.followingBinNight?.bins.map((b) => b.name)).toEqual(['Glass']);
    });
});

// ─── 4. Endpoints: check-in/undo idempotency, Zod, permissions, WS ───────────

describe('routines API, Zod validation, permissions & idempotency', () => {
    it('creates, checks in idempotently (preserving first actor), undoes idempotently, and broadcasts only on real changes', async () => {
        const created = await request(app).post('/api/circe/routines').send({
            name: 'Feed Poppy',
            category: 'pet',
            icon: 'paw-print',
            scheduleType: 'twice_daily',
            dueByTime: '08:30',
            dueByTimePm: '18:30',
            pinToKiosk: true,
        });
        expect(created.status).toBe(201);
        const routineId = created.body.data.id as string;
        expect(sockets.sent).toEqual([{ familyId: FAMILY_A, entity: 'routines', action: 'created' }]);
        sockets.sent = [];

        // Missing slotKey on twice_daily -> 400
        const badSlot = await request(app).post(`/api/circe/routines/${routineId}/check-in`).send({});
        expect(badSlot.status).toBe(400);

        // Dave checks in AM
        auth.actualUserId = USER_D;
        const first = await request(app).post(`/api/circe/routines/${routineId}/check-in`).send({ slotKey: 'am' });
        expect(first.status).toBe(200);
        expect(first.body.data.alreadyCompleted).toBe(false);
        expect(first.body.data.overview.routines[0].slots[0].completedBy.initial).toBe('D');
        expect(sockets.sent).toHaveLength(1);

        // Sam taps AM at the same moment -> idempotent, keeps Dave, no extra broadcast
        auth.actualUserId = USER_M;
        const second = await request(app).post(`/api/circe/routines/${routineId}/check-in`).send({ slotKey: 'am' });
        expect(second.status).toBe(200);
        expect(second.body.data.alreadyCompleted).toBe(true);
        expect(second.body.data.overview.routines[0].slots[0].completedBy.initial).toBe('D');
        expect(sockets.sent).toHaveLength(1);

        // Undo AM twice -> first removes & broadcasts, second is a calm no-op
        const undo1 = await request(app).delete(`/api/circe/routines/${routineId}/check-in?slotKey=am`);
        expect(undo1.status).toBe(200);
        expect(undo1.body.data.removed).toBe(true);
        expect(undo1.body.data.overview.routines[0].slots[0].completed).toBe(false);
        expect(sockets.sent).toHaveLength(2);

        const undo2 = await request(app).delete(`/api/circe/routines/${routineId}/check-in?slotKey=am`);
        expect(undo2.status).toBe(200);
        expect(undo2.body.data.removed).toBe(false);
        expect(sockets.sent).toHaveLength(2);
    });

    it('toggles bins out idempotently and enforces Zod + parent permissions + family isolation', async () => {
        // Child cannot create routines/bins or apply presets
        auth.parent = false;
        expect((await request(app).post('/api/circe/routines').send({
            name: 'X', category: 'home', icon: 'home', scheduleType: 'daily',
        })).status).toBe(403);
        expect((await request(app).post('/api/circe/routines/presets').send({ presetKeys: ['litter_tray'] })).status).toBe(403);

        // Parent applies presets twice (second call skips duplicates)
        auth.parent = true;
        const p1 = await request(app).post('/api/circe/routines/presets').send({
            presetKeys: ['litter_tray', 'council_bins'],
            binCollectionWeekday: 2,
            recyclingThisWeek: true,
        });
        expect(p1.status).toBe(201);
        expect(p1.body.data.addedRoutines).toBe(1);
        expect(p1.body.data.addedBins).toBe(3);

        const p2 = await request(app).post('/api/circe/routines/presets').send({
            presetKeys: ['litter_tray', 'council_bins'],
            binCollectionWeekday: 2,
        });
        expect(p2.status).toBe(201);
        expect(p2.body.data.addedRoutines).toBe(0);
        expect(p2.body.data.addedBins).toBe(0);

        const collectionDate = p1.body.data.overview.binNight.collectionDate as string;

        // Child CAN check in & mark bins out
        auth.parent = false;
        sockets.sent = [];
        const b1 = await request(app).put('/api/circe/routines/bins/out').send({ collectionDate, binsOut: true });
        expect(b1.status).toBe(200);
        expect(b1.body.data.changed).toBe(true);
        expect(b1.body.data.overview.binNight.binsOut).toBe(true);
        expect(sockets.sent).toHaveLength(1);

        const b2 = await request(app).put('/api/circe/routines/bins/out').send({ collectionDate, binsOut: true });
        expect(b2.status).toBe(200);
        expect(b2.body.data.changed).toBe(false);
        expect(sockets.sent).toHaveLength(1);

        // Zod rejects bad payloads
        auth.parent = true;
        expect((await request(app).post('/api/circe/routines').send({
            name: 'Test', category: 'home', icon: 'home', scheduleType: 'daily', dueByTime: '25:00',
        })).status).toBe(400);
        expect((await request(app).post('/api/circe/routines').send({
            name: 'Test', category: 'home', icon: 'home', scheduleType: 'daily', extra: 1,
        })).status).toBe(400);
        expect((await request(app).post('/api/circe/routines/bins').send({
            name: 'Recycling', lidColor: 'yellow', collectionWeekday: 2, cadence: 'fortnightly',
        })).status).toBe(400);
        expect((await request(app).post('/api/circe/routines/bins').send({
            name: 'Recycling', lidColor: 'yellow', collectionWeekday: 2, cadence: 'fortnightly', anchorDate: '2026-02-30',
        })).status).toBe(400);
        expect((await request(app).put('/api/circe/routines/not-a-uuid').send({ name: 'X' })).status).toBe(400);

        // Cross-family isolation returns 404
        const routineId = p1.body.data.overview.routines[0].id as string;
        auth.familyId = FAMILY_B;
        expect((await request(app).post(`/api/circe/routines/${routineId}/check-in`).send({})).status).toBe(404);

        // Archived routine rejects new check-ins with 404
        auth.familyId = FAMILY_A;
        expect((await request(app).put(`/api/circe/routines/${routineId}`).send({ archived: true })).status).toBe(200);
        expect((await request(app).post(`/api/circe/routines/${routineId}/check-in`).send({})).status).toBe(404);
    });
});

// ─── 5. Migration & family ownership integrity ───────────────────────────────

describe('migration and family ownership registration', () => {
    it('registers circe/0009-daily-routines-and-bins and lists every new table and actor FK in familyData.ts', () => {
        const ids = circeMigrations.map((m) => m.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids).toContain('circe/0009-daily-routines-and-bins');

        const tables = new Set(FAMILY_TABLES.map((t) => `${t.table}.${t.column}`));
        expect(tables.has('circe_routines.user_id')).toBe(true);
        expect(tables.has('circe_routine_logs.user_id')).toBe(true);
        expect(tables.has('circe_bin_schedules.user_id')).toBe(true);
        expect(tables.has('circe_bin_logs.user_id')).toBe(true);

        const refs = new Set(ACCOUNT_REFERENCES);
        expect(refs.has('circe_routines.created_by')).toBe(true);
        expect(refs.has('circe_routine_logs.completed_by_user_id')).toBe(true);
        expect(refs.has('circe_bin_schedules.created_by')).toBe(true);
        expect(refs.has('circe_bin_logs.completed_by_user_id')).toBe(true);
    });
});
