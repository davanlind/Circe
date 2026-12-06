// Static GitHub Pages demo data & handlers for Daily Routines, Pet Care & Bin Night Tracker.
// Mirrors /api/circe/routines/* without any network or AI calls.

import type {
    ApplyRoutinePresetsRequest,
    BinLidColor,
    BinOutToggleRequest,
    BinSchedule,
    BriefingBinNight,
    BriefingRoutineItem,
    CreateBinScheduleRequest,
    CreateRoutineRequest,
    RoutineHistoryDay,
    RoutineItem,
    RoutineSlotKey,
    RoutinesOverview,
    UpdateBinScheduleRequest,
    UpdateRoutineRequest,
} from '@openfamily/shared';

type Json = Record<string, unknown>;
const ok = <T,>(data: T) => ({ success: true, data });

const pad2 = (n: number) => String(n).padStart(2, '0');
const localDay = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const addDays = (day: string, offset: number): string => {
    const [y, m, d] = day.split('-').map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + offset));
    return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
};
const isoWeekday = (day: string): number => {
    const [y, m, d] = day.split('-').map(Number);
    return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
};
const weekMonday = (day: string): string => addDays(day, -(isoWeekday(day) - 1));

const DAVE = { id: 'demo-dave', name: 'Dave', initial: 'D', color: '#3B82F6', avatar: null };
const MARTHA = { id: 'demo-martha', name: 'Sam', initial: 'S', color: '#8E7CE0', avatar: null };

const makeHistory = (today: string, scheduleType: RoutineItem['scheduleType'], amDoneToday: boolean, pmDoneToday: boolean): RoutineHistoryDay[] => {
    const days: RoutineHistoryDay[] = [];
    for (let i = -6; i <= 0; i += 1) {
        const d = addDays(today, i);
        const isToday = i === 0;
        const weekday = isoWeekday(d);
        if (scheduleType === 'twice_daily') {
            const am = isToday ? amDoneToday : i !== -3;
            const pm = isToday ? pmDoneToday : i !== -5;
            const doneCount = Number(am) + Number(pm);
            days.push({
                date: d,
                weekday,
                isToday,
                status: doneCount === 2 ? 'done' : doneCount === 1 ? 'partial' : isToday ? 'pending' : 'missed',
                doneCount,
                expectedCount: 2,
                amDone: am,
                pmDone: pm,
            });
        } else if (scheduleType === 'weekly') {
            days.push({
                date: d,
                weekday,
                isToday,
                status: i === -2 ? 'done' : amDoneToday ? 'covered' : isToday ? 'pending' : 'missed',
                doneCount: amDoneToday || i === -2 ? 1 : 0,
                expectedCount: 1,
            });
        } else {
            const done = isToday ? amDoneToday : i !== -4;
            days.push({
                date: d,
                weekday,
                isToday,
                status: done ? 'done' : isToday ? 'pending' : 'missed',
                doneCount: done ? 1 : 0,
                expectedCount: 1,
            });
        }
    }
    return days;
};

const buildSeed = (): { routines: RoutineItem[]; bins: BinSchedule[]; binsOutDate: string | null } => {
    const today = localDay(new Date());
    const tomorrow = addDays(today, 1);
    const collectionWeekday = isoWeekday(tomorrow);

    const routines: RoutineItem[] = [
        {
            id: 'r-pet-feed',
            name: 'Feed Poppy',
            category: 'pet',
            icon: 'paw-print',
            scheduleType: 'twice_daily',
            weeklyWeekday: null,
            dueByTime: '08:30',
            dueByTimePm: '18:30',
            pinToKiosk: true,
            sortOrder: 0,
            archived: false,
            slots: [
                {
                    slotKey: 'am',
                    localDate: today,
                    completed: true,
                    completedAt: new Date().toISOString(),
                    completedLocalTime: '07:14',
                    completedBy: DAVE,
                    dueByTime: '08:30',
                    overdue: false,
                },
                {
                    slotKey: 'pm',
                    localDate: today,
                    completed: false,
                    completedAt: null,
                    completedLocalTime: null,
                    completedBy: null,
                    dueByTime: '18:30',
                    overdue: false,
                },
            ],
            allDone: false,
            hasOverdue: false,
            history: makeHistory(today, 'twice_daily', true, false),
        },
        {
            id: 'r-litter',
            name: 'Litter Tray',
            category: 'pet',
            icon: 'cat',
            scheduleType: 'daily',
            weeklyWeekday: null,
            dueByTime: '20:00',
            dueByTimePm: null,
            pinToKiosk: true,
            sortOrder: 1,
            archived: false,
            slots: [
                {
                    slotKey: 'daily',
                    localDate: today,
                    completed: false,
                    completedAt: null,
                    completedLocalTime: null,
                    completedBy: null,
                    dueByTime: '20:00',
                    overdue: false,
                },
            ],
            allDone: false,
            hasOverdue: false,
            history: makeHistory(today, 'daily', false, false),
        },
        {
            id: 'r-water',
            name: 'Fresh Water Bowl',
            category: 'pet',
            icon: 'droplets',
            scheduleType: 'daily',
            weeklyWeekday: null,
            dueByTime: '10:00',
            dueByTimePm: null,
            pinToKiosk: true,
            sortOrder: 2,
            archived: false,
            slots: [
                {
                    slotKey: 'daily',
                    localDate: today,
                    completed: true,
                    completedAt: new Date().toISOString(),
                    completedLocalTime: '07:45',
                    completedBy: MARTHA,
                    dueByTime: '10:00',
                    overdue: false,
                },
            ],
            allDone: true,
            hasOverdue: false,
            history: makeHistory(today, 'daily', true, false),
        },
        {
            id: 'r-lock',
            name: 'Lock Up Doors',
            category: 'home',
            icon: 'lock',
            scheduleType: 'daily',
            weeklyWeekday: null,
            dueByTime: '22:00',
            dueByTimePm: null,
            pinToKiosk: true,
            sortOrder: 3,
            archived: false,
            slots: [
                {
                    slotKey: 'daily',
                    localDate: today,
                    completed: false,
                    completedAt: null,
                    completedLocalTime: null,
                    completedBy: null,
                    dueByTime: '22:00',
                    overdue: false,
                },
            ],
            allDone: false,
            hasOverdue: false,
            history: makeHistory(today, 'daily', false, false),
        },
        {
            id: 'r-plants',
            name: 'Water Indoor Plants',
            category: 'habit',
            icon: 'sprout',
            scheduleType: 'weekly',
            weeklyWeekday: 7,
            dueByTime: '18:00',
            dueByTimePm: null,
            pinToKiosk: false,
            sortOrder: 4,
            archived: false,
            slots: [
                {
                    slotKey: 'weekly',
                    localDate: weekMonday(today),
                    completed: false,
                    completedAt: null,
                    completedLocalTime: null,
                    completedBy: null,
                    dueByTime: '18:00',
                    overdue: false,
                },
            ],
            allDone: false,
            hasOverdue: false,
            history: makeHistory(today, 'weekly', false, false),
        },
    ];

    const bins: BinSchedule[] = [
        {
            id: 'b-landfill',
            name: 'Landfill',
            lidColor: 'red',
            collectionWeekday,
            cadence: 'weekly',
            anchorDate: null,
            sortOrder: 0,
            archived: false,
            nextCollectionDate: tomorrow,
        },
        {
            id: 'b-recycling',
            name: 'Recycling',
            lidColor: 'yellow',
            collectionWeekday,
            cadence: 'fortnightly',
            anchorDate: tomorrow,
            sortOrder: 1,
            archived: false,
            nextCollectionDate: tomorrow,
        },
        {
            id: 'b-green',
            name: 'Green Waste',
            lidColor: 'green',
            collectionWeekday,
            cadence: 'fortnightly',
            anchorDate: addDays(tomorrow, 7),
            sortOrder: 2,
            archived: false,
            nextCollectionDate: addDays(tomorrow, 7),
        },
    ];

    return { routines, bins, binsOutDate: null };
};

let state = buildSeed();

const overviewOf = (includeArchived = false): RoutinesOverview => {
    const now = new Date();
    const today = localDay(now);
    const tomorrow = addDays(today, 1);
    const hour = now.getHours();
    const activeRoutines = state.routines.filter((r) => !r.archived);
    const archivedRoutines = state.routines.filter((r) => r.archived);
    const activeBins = state.bins.filter((b) => !b.archived);
    const tonightBins = activeBins.filter((b) => b.nextCollectionDate === tomorrow);
    const nextBins = tonightBins.length > 0 ? tonightBins : activeBins.slice(0, 1);
    const collectionDate = nextBins[0]?.nextCollectionDate ?? tomorrow;
    const binsOut = state.binsOutDate === collectionDate;

    return {
        date: today,
        localTime: `${pad2(hour)}:${pad2(now.getMinutes())}`,
        timeZone: 'Australia/Melbourne',
        routines: activeRoutines,
        archivedCount: archivedRoutines.length,
        ...(includeArchived ? { archivedRoutines } : {}),
        bins: activeBins,
        binNight: activeBins.length > 0
            ? {
                collectionDate,
                putOutDate: today,
                collectionWeekday: isoWeekday(collectionDate),
                daysUntilCollection: 1,
                daysUntilPutOut: 0,
                phase: hour >= 16 ? 'tonight_evening' : 'tonight',
                bins: nextBins,
                binsOut,
                completedAt: binsOut ? now.toISOString() : null,
                completedLocalTime: binsOut ? `${pad2(hour)}:${pad2(now.getMinutes())}` : null,
                completedBy: binsOut ? DAVE : null,
            }
            : null,
        followingBinNight: activeBins.length > 1
            ? {
                collectionDate: addDays(collectionDate, 7),
                putOutDate: addDays(collectionDate, 6),
                collectionWeekday: isoWeekday(collectionDate),
                bins: activeBins.filter((b) => b.cadence === 'weekly' || b.lidColor === 'green'),
            }
            : null,
    };
};

export const demoBriefingRoutines = (): {
    pendingPinned: BriefingRoutineItem[];
    binNight: BriefingBinNight | null;
} => {
    const ov = overviewOf();
    const pendingPinned: BriefingRoutineItem[] = [];
    for (const r of ov.routines) {
        if (!r.pinToKiosk) continue;
        for (const s of r.slots) {
            if (s.completed) continue;
            pendingPinned.push({
                id: `${r.id}:${s.slotKey}`,
                routineId: r.id,
                name: r.name,
                category: r.category,
                scheduleType: r.scheduleType,
                slotKey: s.slotKey,
                dueByTime: s.dueByTime,
                overdue: s.overdue,
            });
        }
    }
    const binNight: BriefingBinNight | null = ov.binNight
        ? {
            collectionDate: ov.binNight.collectionDate,
            putOutDate: ov.binNight.putOutDate,
            phase: ov.binNight.phase,
            bins: ov.binNight.bins.map((b) => ({ id: b.id, name: b.name, lidColor: b.lidColor })),
            binsOut: ov.binNight.binsOut,
        }
        : null;
    return { pendingPinned, binNight };
};

export function demoRoutinesApi(
    method: string,
    path: string,
    query: Record<string, string>,
    body: Json,
): unknown {
    if (!path.startsWith('/api/circe/routines')) return undefined;
    const sub = path.slice('/api/circe/routines'.length);

    if ((sub === '' || sub === '/') && method === 'GET') {
        return ok(overviewOf(query.includeArchived === 'true'));
    }
    if ((sub === '' || sub === '/') && method === 'POST') {
        const input = body as unknown as CreateRoutineRequest;
        const today = localDay(new Date());
        const id = `r-${Date.now()}`;
        const slots = input.scheduleType === 'twice_daily'
            ? (['am', 'pm'] as RoutineSlotKey[]).map((slotKey) => ({
                slotKey,
                localDate: today,
                completed: false,
                completedAt: null,
                completedLocalTime: null,
                completedBy: null,
                dueByTime: slotKey === 'am' ? input.dueByTime ?? null : input.dueByTimePm ?? null,
                overdue: false,
            }))
            : [{
                slotKey: (input.scheduleType === 'weekly' ? 'weekly' : 'daily') as RoutineSlotKey,
                localDate: input.scheduleType === 'weekly' ? weekMonday(today) : today,
                completed: false,
                completedAt: null,
                completedLocalTime: null,
                completedBy: null,
                dueByTime: input.dueByTime ?? null,
                overdue: false,
            }];
        state.routines.push({
            id,
            name: input.name,
            category: input.category,
            icon: input.icon,
            scheduleType: input.scheduleType,
            weeklyWeekday: input.weeklyWeekday ?? null,
            dueByTime: input.dueByTime ?? null,
            dueByTimePm: input.dueByTimePm ?? null,
            pinToKiosk: input.pinToKiosk ?? true,
            sortOrder: state.routines.length,
            archived: false,
            slots,
            allDone: false,
            hasOverdue: false,
            history: makeHistory(today, input.scheduleType, false, false),
        });
        return ok({ id, overview: overviewOf() });
    }
    if (sub === '/reorder' && method === 'PUT') {
        const ids = (body.ids as string[]) ?? [];
        const map = new Map(state.routines.map((r) => [r.id, r]));
        state.routines = ids.map((id, idx) => ({ ...map.get(id)!, sortOrder: idx })).filter((r) => Boolean(r.id));
        return ok(overviewOf());
    }
    if (sub === '/presets' && method === 'POST') {
        const req = body as unknown as ApplyRoutinePresetsRequest;
        return ok({ addedRoutines: req.presetKeys.length, addedBins: 0, overview: overviewOf() });
    }
    if (sub === '/bins/out' && method === 'PUT') {
        const req = body as unknown as BinOutToggleRequest;
        state.binsOutDate = req.binsOut ? req.collectionDate : null;
        return ok({ changed: true, overview: overviewOf() });
    }
    if (sub === '/bins/reorder' && method === 'PUT') {
        const ids = (body.ids as string[]) ?? [];
        const map = new Map(state.bins.map((b) => [b.id, b]));
        state.bins = ids.map((id, idx) => ({ ...map.get(id)!, sortOrder: idx })).filter((b) => Boolean(b.id));
        return ok(overviewOf());
    }
    if (sub === '/bins' && method === 'POST') {
        const req = body as unknown as CreateBinScheduleRequest;
        const id = `b-${Date.now()}`;
        const tomorrow = addDays(localDay(new Date()), 1);
        state.bins.push({
            id,
            name: req.name,
            lidColor: req.lidColor as BinLidColor,
            collectionWeekday: req.collectionWeekday,
            cadence: req.cadence,
            anchorDate: req.anchorDate ?? null,
            sortOrder: state.bins.length,
            archived: false,
            nextCollectionDate: tomorrow,
        });
        return ok({ id, overview: overviewOf() });
    }
    if (sub.startsWith('/bins/') && method === 'PUT') {
        const id = sub.slice('/bins/'.length);
        const patch = body as unknown as UpdateBinScheduleRequest;
        state.bins = state.bins.map((b) => (b.id === id ? { ...b, ...patch } : b));
        return ok(overviewOf());
    }
    if (sub.startsWith('/bins/') && method === 'DELETE') {
        const id = sub.slice('/bins/'.length);
        state.bins = state.bins.filter((b) => b.id !== id);
        return ok(overviewOf());
    }

    const checkMatch = /^\/([^/]+)\/check-in$/.exec(sub);
    if (checkMatch) {
        const id = checkMatch[1];
        const slotKey = (query.slotKey || body.slotKey || 'daily') as RoutineSlotKey;
        const now = new Date();
        const hhmm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
        const complete = method === 'POST';
        state.routines = state.routines.map((r) => {
            if (r.id !== id) return r;
            const slots = r.slots.map((s) =>
                s.slotKey === slotKey
                    ? {
                        ...s,
                        completed: complete,
                        completedAt: complete ? now.toISOString() : null,
                        completedLocalTime: complete ? hhmm : null,
                        completedBy: complete ? DAVE : null,
                        overdue: false,
                    }
                    : s,
            );
            return { ...r, slots, allDone: slots.every((s) => s.completed), hasOverdue: slots.some((s) => s.overdue) };
        });
        return ok(complete ? { alreadyCompleted: false, overview: overviewOf() } : { removed: true, overview: overviewOf() });
    }

    const itemMatch = /^\/([^/]+)$/.exec(sub);
    if (itemMatch && method === 'PUT') {
        const id = itemMatch[1];
        const patch = body as unknown as UpdateRoutineRequest;
        state.routines = state.routines.map((r) => (r.id === id ? { ...r, ...patch } : r));
        return ok(overviewOf());
    }
    if (itemMatch && method === 'DELETE') {
        const id = itemMatch[1];
        state.routines = state.routines.filter((r) => r.id !== id);
        return ok(overviewOf());
    }

    return undefined;
}
