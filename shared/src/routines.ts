// Circe Daily Routines, Pet Care & Bin Night Tracker: the contract between
// server (services/routines, routes/routines.ts) and client (lib/routines.ts,
// pages/Routines.tsx, KioskRoutinesCard.tsx). Types only: imported with
// `import type`, so nothing here runs.

import type { NoteAuthor } from './notes';

export type RoutineCategory = 'pet' | 'home' | 'habit';

export type RoutineScheduleType = 'daily' | 'twice_daily' | 'weekly';

export type RoutineSlotKey = 'daily' | 'am' | 'pm' | 'weekly';

export type RoutineIcon =
    | 'paw-print'
    | 'dog'
    | 'cat'
    | 'fish'
    | 'bone'
    | 'droplets'
    | 'pill'
    | 'utensils'
    | 'coffee'
    | 'sprout'
    | 'home'
    | 'lock'
    | 'shield-check'
    | 'flame'
    | 'sun'
    | 'moon'
    | 'bed'
    | 'book-open'
    | 'dumbbell'
    | 'heart'
    | 'trash-2'
    | 'bath'
    | 'check-circle'
    | 'bell';

export type BinLidColor = 'red' | 'yellow' | 'green' | 'purple';

export type BinCadence = 'weekly' | 'fortnightly';

export type BinNightPhase =
    | 'collection_today'
    | 'tonight_evening'
    | 'tonight'
    | 'tomorrow_night'
    | 'upcoming';

export type RoutineHistoryStatus =
    | 'done'
    | 'partial'
    | 'missed'
    | 'pending'
    | 'overdue'
    | 'covered';

export type RoutinePresetKey =
    | 'pet_morning_feed'
    | 'pet_evening_feed'
    | 'pet_feed_twice_daily'
    | 'litter_tray'
    | 'water_bowl'
    | 'lock_doors'
    | 'dishwasher'
    | 'council_bins';

export type RoutineActor = NoteAuthor;

export interface RoutineSlotState {
    slotKey: RoutineSlotKey;
    localDate: string;
    completed: boolean;
    completedAt: string | null;
    completedLocalTime: string | null;
    completedBy: RoutineActor | null;
    dueByTime: string | null;
    overdue: boolean;
}

export interface RoutineHistoryDay {
    date: string;
    weekday: number;
    isToday: boolean;
    status: RoutineHistoryStatus;
    doneCount: number;
    expectedCount: number;
    amDone?: boolean;
    pmDone?: boolean;
}

export interface RoutineItem {
    id: string;
    name: string;
    category: RoutineCategory;
    icon: RoutineIcon;
    scheduleType: RoutineScheduleType;
    weeklyWeekday: number | null;
    dueByTime: string | null;
    dueByTimePm: string | null;
    pinToKiosk: boolean;
    sortOrder: number;
    archived: boolean;
    slots: RoutineSlotState[];
    allDone: boolean;
    hasOverdue: boolean;
    history: RoutineHistoryDay[];
}

export interface BinSchedule {
    id: string;
    name: string;
    lidColor: BinLidColor;
    collectionWeekday: number;
    cadence: BinCadence;
    anchorDate: string | null;
    sortOrder: number;
    archived: boolean;
    nextCollectionDate: string;
}

export interface BinNightSummary {
    collectionDate: string;
    putOutDate: string;
    collectionWeekday: number;
    daysUntilCollection: number;
    daysUntilPutOut: number;
    phase: BinNightPhase;
    bins: BinSchedule[];
    binsOut: boolean;
    completedAt: string | null;
    completedLocalTime: string | null;
    completedBy: RoutineActor | null;
}

export interface UpcomingBinCollection {
    collectionDate: string;
    putOutDate: string;
    collectionWeekday: number;
    bins: BinSchedule[];
}

export interface RoutinesOverview {
    date: string;
    localTime: string;
    timeZone: string;
    routines: RoutineItem[];
    archivedCount: number;
    archivedRoutines?: RoutineItem[];
    bins: BinSchedule[];
    binNight: BinNightSummary | null;
    followingBinNight: UpcomingBinCollection | null;
}

export interface CreateRoutineRequest {
    name: string;
    category: RoutineCategory;
    icon: RoutineIcon;
    scheduleType: RoutineScheduleType;
    weeklyWeekday?: number | null;
    dueByTime?: string | null;
    dueByTimePm?: string | null;
    pinToKiosk?: boolean;
}

export type UpdateRoutineRequest = Partial<CreateRoutineRequest> & {
    archived?: boolean;
    sortOrder?: number;
};

export interface ReorderIdsRequest {
    ids: string[];
}

export interface RoutineCheckInRequest {
    slotKey?: RoutineSlotKey;
    localDate?: string;
}

export interface CreateBinScheduleRequest {
    name: string;
    lidColor: BinLidColor;
    collectionWeekday: number;
    cadence: BinCadence;
    anchorDate?: string | null;
}

export type UpdateBinScheduleRequest = Partial<CreateBinScheduleRequest> & {
    archived?: boolean;
    sortOrder?: number;
};

export interface BinOutToggleRequest {
    collectionDate: string;
    binsOut: boolean;
}

export interface ApplyRoutinePresetsRequest {
    presetKeys: RoutinePresetKey[];
    binCollectionWeekday?: number;
    recyclingThisWeek?: boolean;
}

export interface RoutineCheckInResult {
    alreadyCompleted: boolean;
    overview: RoutinesOverview;
}

export interface RoutineUndoResult {
    removed: boolean;
    overview: RoutinesOverview;
}

export interface BinOutToggleResult {
    changed: boolean;
    overview: RoutinesOverview;
}

export interface ApplyRoutinePresetsResult {
    addedRoutines: number;
    addedBins: number;
    overview: RoutinesOverview;
}
