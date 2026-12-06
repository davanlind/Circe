import { useCallback, useEffect, useRef, useState } from 'react';
import type {
    ApplyRoutinePresetsRequest,
    ApplyRoutinePresetsResult,
    BinCadence,
    BinLidColor,
    BinOutToggleRequest,
    BinOutToggleResult,
    CreateBinScheduleRequest,
    CreateRoutineRequest,
    RoutineCheckInRequest,
    RoutineCheckInResult,
    RoutineIcon,
    RoutineUndoResult,
    RoutinesOverview,
    UpdateBinScheduleRequest,
    UpdateRoutineRequest,
} from '@openfamily/shared';
import {
    Bath,
    Bed,
    Bell,
    Bone,
    BookOpen,
    Cat,
    CheckCircle2,
    Coffee,
    Dog,
    Droplets,
    Dumbbell,
    Fish,
    Flame,
    Heart,
    Home,
    Lock,
    Moon,
    PawPrint,
    Pill,
    ShieldCheck,
    Sprout,
    Sun,
    Trash2,
    Utensils,
    type LucideIcon,
} from 'lucide-react';
import { api } from './api';
import { useWebSocketUpdates } from '../hooks/useWebSocketUpdates';

export type {
    ApplyRoutinePresetsRequest,
    ApplyRoutinePresetsResult,
    BinCadence,
    BinLidColor,
    BinNightPhase,
    BinNightSummary,
    BinOutToggleRequest,
    BinOutToggleResult,
    BinSchedule,
    CreateBinScheduleRequest,
    CreateRoutineRequest,
    ReorderIdsRequest,
    RoutineActor,
    RoutineCategory,
    RoutineCheckInRequest,
    RoutineCheckInResult,
    RoutineHistoryDay,
    RoutineHistoryStatus,
    RoutineIcon,
    RoutineItem,
    RoutinePresetKey,
    RoutineScheduleType,
    RoutineSlotKey,
    RoutineSlotState,
    RoutineUndoResult,
    RoutinesOverview,
    UpcomingBinCollection,
    UpdateBinScheduleRequest,
    UpdateRoutineRequest,
} from '@openfamily/shared';

const BASE = '/api/circe/routines';

export const fetchRoutinesOverview = async (includeArchived = false): Promise<RoutinesOverview> => {
    const query = includeArchived ? '?includeArchived=true' : '';
    return (await api.get<{ success: boolean; data: RoutinesOverview }>(`${BASE}${query}`)).data;
};

export const createRoutine = async (
    payload: CreateRoutineRequest,
): Promise<{ id: string; overview: RoutinesOverview }> =>
    (await api.post<{ success: boolean; data: { id: string; overview: RoutinesOverview } }>(BASE, payload)).data;

export const updateRoutine = async (
    id: string,
    payload: UpdateRoutineRequest,
): Promise<RoutinesOverview> =>
    (await api.put<{ success: boolean; data: RoutinesOverview }>(`${BASE}/${encodeURIComponent(id)}`, payload)).data;

export const deleteRoutine = async (id: string): Promise<RoutinesOverview> =>
    (await api.delete<{ success: boolean; data: RoutinesOverview }>(`${BASE}/${encodeURIComponent(id)}`)).data;

export const reorderRoutines = async (ids: string[]): Promise<RoutinesOverview> =>
    (await api.put<{ success: boolean; data: RoutinesOverview }>(`${BASE}/reorder`, { ids })).data;

export const checkInRoutine = async (
    id: string,
    payload: RoutineCheckInRequest,
): Promise<RoutineCheckInResult> =>
    (await api.post<{ success: boolean; data: RoutineCheckInResult }>(
        `${BASE}/${encodeURIComponent(id)}/check-in`,
        payload,
    )).data;

export const undoRoutineCheckIn = async (
    id: string,
    payload: RoutineCheckInRequest,
): Promise<RoutineUndoResult> => {
    const params = new URLSearchParams();
    if (payload.slotKey) params.set('slotKey', payload.slotKey);
    if (payload.localDate) params.set('localDate', payload.localDate);
    const qs = params.toString();
    return (await api.delete<{ success: boolean; data: RoutineUndoResult }>(
        `${BASE}/${encodeURIComponent(id)}/check-in${qs ? `?${qs}` : ''}`,
    )).data;
};

export const createBinSchedule = async (
    payload: CreateBinScheduleRequest,
): Promise<{ id: string; overview: RoutinesOverview }> =>
    (await api.post<{ success: boolean; data: { id: string; overview: RoutinesOverview } }>(
        `${BASE}/bins`,
        payload,
    )).data;

export const updateBinSchedule = async (
    binId: string,
    payload: UpdateBinScheduleRequest,
): Promise<RoutinesOverview> =>
    (await api.put<{ success: boolean; data: RoutinesOverview }>(
        `${BASE}/bins/${encodeURIComponent(binId)}`,
        payload,
    )).data;

export const deleteBinSchedule = async (binId: string): Promise<RoutinesOverview> =>
    (await api.delete<{ success: boolean; data: RoutinesOverview }>(
        `${BASE}/bins/${encodeURIComponent(binId)}`,
    )).data;

export const reorderBinSchedules = async (ids: string[]): Promise<RoutinesOverview> =>
    (await api.put<{ success: boolean; data: RoutinesOverview }>(`${BASE}/bins/reorder`, { ids })).data;

export const toggleBinsOut = async (payload: BinOutToggleRequest): Promise<BinOutToggleResult> =>
    (await api.put<{ success: boolean; data: BinOutToggleResult }>(`${BASE}/bins/out`, payload)).data;

export const applyRoutinePresets = async (
    payload: ApplyRoutinePresetsRequest,
): Promise<ApplyRoutinePresetsResult> =>
    (await api.post<{ success: boolean; data: ApplyRoutinePresetsResult }>(`${BASE}/presets`, payload)).data;

/** Formats a household wall-clock "HH:mm" string without shifting by browser timezone. */
export const formatHouseholdClock = (hhmm: string | null | undefined, clock: '12h' | '24h'): string => {
    if (!hhmm) return '';
    const match = /^(\d{2}):(\d{2})/.exec(hhmm);
    if (!match) return hhmm;
    const hours = Number(match[1]);
    const minutes = match[2];
    if (clock === '24h') return `${String(hours).padStart(2, '0')}:${minutes}`;
    const period = hours < 12 ? 'AM' : 'PM';
    const hour12 = hours % 12 === 0 ? 12 : hours % 12;
    return `${hour12}:${minutes} ${period}`;
};

export const ROUTINE_ICON_MAP: Record<RoutineIcon, LucideIcon> = {
    'paw-print': PawPrint,
    dog: Dog,
    cat: Cat,
    fish: Fish,
    bone: Bone,
    droplets: Droplets,
    pill: Pill,
    utensils: Utensils,
    coffee: Coffee,
    sprout: Sprout,
    home: Home,
    lock: Lock,
    'shield-check': ShieldCheck,
    flame: Flame,
    sun: Sun,
    moon: Moon,
    bed: Bed,
    'book-open': BookOpen,
    dumbbell: Dumbbell,
    heart: Heart,
    'trash-2': Trash2,
    bath: Bath,
    'check-circle': CheckCircle2,
    bell: Bell,
};

export const ROUTINE_ICONS_LIST = Object.keys(ROUTINE_ICON_MAP) as RoutineIcon[];

export const BIN_LID_STYLES: Record<BinLidColor, { hex: string; border: string; bg: string; text: string }> = {
    red: {
        hex: '#E04F5F',
        border: 'border-rose-500/45',
        bg: 'bg-rose-500/12',
        text: 'text-rose-700 dark:text-rose-300',
    },
    yellow: {
        hex: '#F2C14E',
        border: 'border-amber-500/45',
        bg: 'bg-amber-500/12',
        text: 'text-amber-800 dark:text-amber-300',
    },
    green: {
        hex: '#3FA86F',
        border: 'border-emerald-500/45',
        bg: 'bg-emerald-500/12',
        text: 'text-emerald-800 dark:text-emerald-300',
    },
    purple: {
        hex: '#8E7CE0',
        border: 'border-violet-500/45',
        bg: 'bg-violet-500/12',
        text: 'text-violet-800 dark:text-violet-300',
    },
};

const pad2 = (n: number) => String(n).padStart(2, '0');
const addCivilDays = (day: string, days: number): string => {
    const [y, m, d] = day.split('-').map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + days));
    return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
};
const isoWeekday = (day: string): number => {
    const [y, m, d] = day.split('-').map(Number);
    return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
};

/** Pure client preview of the next collection YYYY-MM-DD when editing a bin rotation. */
export const previewNextBinDate = (
    collectionWeekday: number,
    cadence: BinCadence,
    anchorDate: string | null,
    fromDay?: string,
): string | null => {
    const now = new Date();
    const start = fromDay || `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
    if (cadence === 'fortnightly' && (!anchorDate || !/^\d{4}-\d{2}-\d{2}$/.test(anchorDate))) {
        return null;
    }
    const anchorMonday = anchorDate ? addCivilDays(anchorDate, -(isoWeekday(anchorDate) - 1)) : '';
    for (let i = 0; i < 14; i += 1) {
        const candidate = addCivilDays(start, i);
        if (isoWeekday(candidate) !== collectionWeekday) continue;
        if (cadence === 'weekly') return candidate;
        const candMonday = addCivilDays(candidate, -(isoWeekday(candidate) - 1));
        const [ay, am, ad] = anchorMonday.split('-').map(Number);
        const [cy, cm, cd] = candMonday.split('-').map(Number);
        const weekDiff = Math.round((Date.UTC(cy, cm - 1, cd) - Date.UTC(ay, am - 1, ad)) / (7 * 86_400_000));
        if (((weekDiff % 2) + 2) % 2 === 0) return candidate;
    }
    return null;
};

const REFRESH_MS = 60_000;

export interface RoutinesFeed {
    data: RoutinesOverview | null;
    status: 'loading' | 'ready' | 'error';
    reload: () => Promise<void>;
    setData: React.Dispatch<React.SetStateAction<RoutinesOverview | null>>;
}

/** Keeps the routines & bin night overview synced via WebSocket and a 60 s rollover check. */
export const useRoutines = (options: { enabled?: boolean; includeArchived?: boolean } = {}): RoutinesFeed => {
    const enabled = options.enabled !== false;
    const includeArchived = Boolean(options.includeArchived);
    const [data, setData] = useState<RoutinesOverview | null>(null);
    const [status, setStatus] = useState<RoutinesFeed['status']>('loading');
    const latest = useRef(0);

    const reload = useCallback(async () => {
        if (!enabled) return;
        const ticket = latest.current + 1;
        latest.current = ticket;
        try {
            const answer = await fetchRoutinesOverview(includeArchived);
            if (latest.current !== ticket) return;
            setData(answer);
            setStatus('ready');
        } catch {
            if (latest.current !== ticket) return;
            setStatus((current) => (current === 'ready' ? current : 'error'));
        }
    }, [enabled, includeArchived]);

    useEffect(() => {
        if (!enabled) return undefined;
        void reload();
        const interval = window.setInterval(() => { void reload(); }, REFRESH_MS);
        const onVisible = () => {
            if (document.visibilityState === 'visible') void reload();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            window.clearInterval(interval);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [enabled, reload]);

    useWebSocketUpdates('routines', () => {
        if (enabled) void reload();
    });
    useWebSocketUpdates('household', () => {
        if (enabled) void reload();
    });

    return { data, status, reload, setData };
};
