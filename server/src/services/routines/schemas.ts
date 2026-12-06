// Circe Daily Routines, Pet Care & Bin Night Tracker: Zod v4 validation
// schemas + compile-time contract checks against shared/src/routines.ts, plus
// the optional starter presets (zero AI calls).

import { z } from 'zod';
import type {
    ApplyRoutinePresetsRequest,
    BinCadence,
    BinLidColor,
    BinOutToggleRequest,
    CreateBinScheduleRequest,
    CreateRoutineRequest,
    ReorderIdsRequest,
    RoutineCategory,
    RoutineCheckInRequest,
    RoutineIcon,
    RoutinePresetKey,
    RoutineScheduleType,
    RoutineSlotKey,
    UpdateBinScheduleRequest,
    UpdateRoutineRequest,
} from '@openfamily/shared';
import { addDays, isoWeekdayOf } from '../../lib/timeZone';
import { isValidDay } from './schedule';

export const ROUTINE_CATEGORIES = ['pet', 'home', 'habit'] as const satisfies readonly RoutineCategory[];
export const ROUTINE_SCHEDULE_TYPES = ['daily', 'twice_daily', 'weekly'] as const satisfies readonly RoutineScheduleType[];
export const ROUTINE_SLOT_KEYS = ['daily', 'am', 'pm', 'weekly'] as const satisfies readonly RoutineSlotKey[];
export const ROUTINE_ICONS = [
    'paw-print', 'dog', 'cat', 'fish', 'bone', 'droplets', 'pill', 'utensils',
    'coffee', 'sprout', 'home', 'lock', 'shield-check', 'flame', 'sun', 'moon',
    'bed', 'book-open', 'dumbbell', 'heart', 'trash-2', 'bath', 'check-circle', 'bell',
] as const satisfies readonly RoutineIcon[];
export const BIN_LID_COLORS = ['red', 'yellow', 'green', 'purple'] as const satisfies readonly BinLidColor[];
export const BIN_CADENCES = ['weekly', 'fortnightly'] as const satisfies readonly BinCadence[];
export const PRESET_KEYS = [
    'pet_morning_feed',
    'pet_evening_feed',
    'pet_feed_twice_daily',
    'litter_tray',
    'water_bowl',
    'lock_doors',
    'dishwasher',
    'council_bins',
] as const satisfies readonly RoutinePresetKey[];

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_ACTIVE_ROUTINES = 60;
export const MAX_ACTIVE_BINS = 20;

export const UuidSchema = z.uuid();
export const DaySchema = z.string().refine(isValidDay, { error: 'a valid calendar date (YYYY-MM-DD)' });
export const TimeSchema = z.string().regex(TIME_PATTERN, { error: 'a time of day as HH:mm (24 h)' });
const RoutineNameSchema = z.string().trim().min(1, { error: 'a routine name' }).max(100, { error: 'at most 100 characters' });
const BinNameSchema = z.string().trim().min(1, { error: 'a bin name' }).max(80, { error: 'at most 80 characters' });
const WeekdaySchema = z.number().int().min(1).max(7);

export const CreateRoutineSchema = z.strictObject({
    name: RoutineNameSchema,
    category: z.enum(ROUTINE_CATEGORIES),
    icon: z.enum(ROUTINE_ICONS),
    scheduleType: z.enum(ROUTINE_SCHEDULE_TYPES),
    weeklyWeekday: WeekdaySchema.nullable().optional(),
    dueByTime: TimeSchema.nullable().optional(),
    dueByTimePm: TimeSchema.nullable().optional(),
    pinToKiosk: z.boolean().optional(),
});

export const UpdateRoutineSchema = z.strictObject({
    name: RoutineNameSchema.optional(),
    category: z.enum(ROUTINE_CATEGORIES).optional(),
    icon: z.enum(ROUTINE_ICONS).optional(),
    scheduleType: z.enum(ROUTINE_SCHEDULE_TYPES).optional(),
    weeklyWeekday: WeekdaySchema.nullable().optional(),
    dueByTime: TimeSchema.nullable().optional(),
    dueByTimePm: TimeSchema.nullable().optional(),
    pinToKiosk: z.boolean().optional(),
    archived: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
}).refine((value) => Object.values(value).some((field) => field !== undefined), {
    error: 'nothing to change',
});

export const ReorderIdsSchema = z.strictObject({
    ids: z.array(UuidSchema).min(1).max(100).refine(
        (ids) => new Set(ids).size === ids.length,
        { error: 'duplicate ids are not allowed' },
    ),
});

export const RoutineCheckInSchema = z.strictObject({
    slotKey: z.enum(ROUTINE_SLOT_KEYS).optional(),
    localDate: DaySchema.optional(),
});

export const CreateBinScheduleSchema = z.strictObject({
    name: BinNameSchema,
    lidColor: z.enum(BIN_LID_COLORS),
    collectionWeekday: WeekdaySchema,
    cadence: z.enum(BIN_CADENCES),
    anchorDate: DaySchema.nullable().optional(),
}).refine((bin) => bin.cadence !== 'fortnightly' || (typeof bin.anchorDate === 'string' && bin.anchorDate.length > 0), {
    path: ['anchorDate'],
    error: 'anchorDate is required for fortnightly bins',
});

export const UpdateBinScheduleSchema = z.strictObject({
    name: BinNameSchema.optional(),
    lidColor: z.enum(BIN_LID_COLORS).optional(),
    collectionWeekday: WeekdaySchema.optional(),
    cadence: z.enum(BIN_CADENCES).optional(),
    anchorDate: DaySchema.nullable().optional(),
    archived: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(10000).optional(),
}).refine((value) => Object.values(value).some((field) => field !== undefined), {
    error: 'nothing to change',
});

export const BinOutToggleSchema = z.strictObject({
    collectionDate: DaySchema,
    binsOut: z.boolean(),
});

export const ApplyRoutinePresetsSchema = z.strictObject({
    presetKeys: z.array(z.enum(PRESET_KEYS)).min(1).max(PRESET_KEYS.length).refine(
        (keys) => new Set(keys).size === keys.length,
        { error: 'duplicate presets are not allowed' },
    ),
    binCollectionWeekday: WeekdaySchema.optional(),
    recyclingThisWeek: z.boolean().optional(),
});

// Compile-time contract verification against shared/src/routines.ts.
type Assert<T extends true> = T;
export type CreateRoutineContractHolds = Assert<z.infer<typeof CreateRoutineSchema> extends CreateRoutineRequest ? true : false>;
export type UpdateRoutineContractHolds = Assert<z.infer<typeof UpdateRoutineSchema> extends UpdateRoutineRequest ? true : false>;
export type ReorderContractHolds = Assert<z.infer<typeof ReorderIdsSchema> extends ReorderIdsRequest ? true : false>;
export type CheckInContractHolds = Assert<z.infer<typeof RoutineCheckInSchema> extends RoutineCheckInRequest ? true : false>;
export type CreateBinContractHolds = Assert<z.infer<typeof CreateBinScheduleSchema> extends CreateBinScheduleRequest ? true : false>;
export type UpdateBinContractHolds = Assert<z.infer<typeof UpdateBinScheduleSchema> extends UpdateBinScheduleRequest ? true : false>;
export type BinOutContractHolds = Assert<z.infer<typeof BinOutToggleSchema> extends BinOutToggleRequest ? true : false>;
export type PresetsContractHolds = Assert<z.infer<typeof ApplyRoutinePresetsSchema> extends ApplyRoutinePresetsRequest ? true : false>;

export interface StarterRoutinePreset {
    key: Exclude<RoutinePresetKey, 'council_bins'>;
    name: string;
    category: RoutineCategory;
    icon: RoutineIcon;
    scheduleType: RoutineScheduleType;
    weeklyWeekday: number | null;
    dueByTime: string | null;
    dueByTimePm: string | null;
    pinToKiosk: boolean;
}

export const STARTER_ROUTINE_PRESETS: Readonly<Record<StarterRoutinePreset['key'], StarterRoutinePreset>> = {
    pet_morning_feed: {
        key: 'pet_morning_feed',
        name: 'Pet Morning Feed',
        category: 'pet',
        icon: 'paw-print',
        scheduleType: 'daily',
        weeklyWeekday: null,
        dueByTime: '08:30',
        dueByTimePm: null,
        pinToKiosk: true,
    },
    pet_evening_feed: {
        key: 'pet_evening_feed',
        name: 'Pet Evening Feed',
        category: 'pet',
        icon: 'bone',
        scheduleType: 'daily',
        weeklyWeekday: null,
        dueByTime: '18:30',
        dueByTimePm: null,
        pinToKiosk: true,
    },
    pet_feed_twice_daily: {
        key: 'pet_feed_twice_daily',
        name: 'Pet Feed (AM / PM)',
        category: 'pet',
        icon: 'paw-print',
        scheduleType: 'twice_daily',
        weeklyWeekday: null,
        dueByTime: '08:30',
        dueByTimePm: '18:30',
        pinToKiosk: true,
    },
    litter_tray: {
        key: 'litter_tray',
        name: 'Litter Tray',
        category: 'pet',
        icon: 'cat',
        scheduleType: 'daily',
        weeklyWeekday: null,
        dueByTime: '20:00',
        dueByTimePm: null,
        pinToKiosk: true,
    },
    water_bowl: {
        key: 'water_bowl',
        name: 'Fresh Water Bowl',
        category: 'pet',
        icon: 'droplets',
        scheduleType: 'daily',
        weeklyWeekday: null,
        dueByTime: '10:00',
        dueByTimePm: null,
        pinToKiosk: true,
    },
    lock_doors: {
        key: 'lock_doors',
        name: 'Lock Up Doors',
        category: 'home',
        icon: 'lock',
        scheduleType: 'daily',
        weeklyWeekday: null,
        dueByTime: '22:00',
        dueByTimePm: null,
        pinToKiosk: true,
    },
    dishwasher: {
        key: 'dishwasher',
        name: 'Run Dishwasher',
        category: 'home',
        icon: 'utensils',
        scheduleType: 'daily',
        weeklyWeekday: null,
        dueByTime: '21:30',
        dueByTimePm: null,
        pinToKiosk: false,
    },
};

export interface StarterBinPreset {
    name: string;
    lidColor: BinLidColor;
    collectionWeekday: number;
    cadence: BinCadence;
    anchorDate: string | null;
}

/**
 * Standard Australian council 3-bin starter rotation:
 * - Landfill (red lid, weekly)
 * - Recycling (yellow lid, fortnightly)
 * - Green Waste (green lid, fortnightly on the alternating week)
 */
export const buildStarterBinPresets = (
    collectionWeekday: number,
    recyclingThisWeek: boolean,
    today: string,
): StarterBinPreset[] => {
    const delta = collectionWeekday - isoWeekdayOf(today);
    const thisWeeksCollection = addDays(today, delta);
    const recyclingAnchor = recyclingThisWeek ? thisWeeksCollection : addDays(thisWeeksCollection, 7);
    const greenAnchor = recyclingThisWeek ? addDays(thisWeeksCollection, 7) : thisWeeksCollection;
    return [
        {
            name: 'Landfill',
            lidColor: 'red',
            collectionWeekday,
            cadence: 'weekly',
            anchorDate: null,
        },
        {
            name: 'Recycling',
            lidColor: 'yellow',
            collectionWeekday,
            cadence: 'fortnightly',
            anchorDate: recyclingAnchor,
        },
        {
            name: 'Green Waste',
            lidColor: 'green',
            collectionWeekday,
            cadence: 'fortnightly',
            anchorDate: greenAnchor,
        },
    ];
};
