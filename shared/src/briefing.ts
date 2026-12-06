// Circe Morning Briefing: what the household should know this morning, in one
// place. The server gathers it (server/src/services/briefing), the Kiosk shows
// it as a card, one Web Push a day carries it to the phones at the household's
// send time, and Cast a Spell reads it out (get_morning_briefing). Types only:
// imported with `import type`.

import type { BeachVerdictLevel, CrowdLevel, WaterQualityStatus, WindShelter } from './spells';
import type { BinLidColor, BinNightPhase, RoutineCategory, RoutineScheduleType, RoutineSlotKey } from './routines';

/** The parts of a briefing, each of which the household can leave out. */
export type BriefingSection = 'calendar' | 'tasks' | 'pantry' | 'weather' | 'beachDay';

/** The household's briefing settings (one set per family, on the owner). */
export interface MorningBriefingSettings {
    /** The Kiosk card and the daily push. Off: neither, though a preview still works. */
    enabled: boolean;
    /** "HH:mm" (24 h) on the household's clocks: when the push goes out. */
    sendTime: string;
    includeCalendar: boolean;
    includeTasks: boolean;
    includePantry: boolean;
    includeWeather: boolean;
    includeBeachDay: boolean;
    /** One Web Push a day to every device of the household that turned notifications on. */
    pushEnabled: boolean;
    /** A one or two sentence summary written by Gemini, with a plain one whenever it cannot answer. */
    aiSummaryEnabled: boolean;
    /** YYYY-MM-DD: the last day the push was sent. Claimed before sending, so it goes once a day. */
    lastSentDate: string | null;
    /** The IANA zone the send time is read in: the family's, else Australia/Melbourne. */
    timeZone: string;
}

/** PUT /api/circe/briefing/settings: any of these, at least one. */
export type MorningBriefingSettingsUpdate = Partial<Pick<MorningBriefingSettings,
    | 'enabled'
    | 'sendTime'
    | 'includeCalendar'
    | 'includeTasks'
    | 'includePantry'
    | 'includeWeather'
    | 'includeBeachDay'
    | 'pushEnabled'
    | 'aiSummaryEnabled'>>;

/**
 * - ok: there is something to say
 * - empty: read, and nothing to say (no events today)
 * - unavailable: could not be read right now (the forecast is offline); the rest of the briefing stands
 * - off: the household left it out of the briefing (or the module is off)
 */
export type BriefingSectionStatus = 'ok' | 'empty' | 'unavailable' | 'off';

export interface BriefingPerson {
    name: string;
    color: string | null;
}

export interface BriefingEvent {
    id: string;
    title: string;
    /** Wall-clock time at home, YYYY-MM-DDTHH:mm; an all-day event starts at T00:00. */
    start: string;
    end: string | null;
    allDay: boolean;
    location: string | null;
    people: BriefingPerson[];
    birthday: boolean;
}

export interface BriefingTask {
    id: string;
    title: string;
    /** YYYY-MM-DD */
    dueDate: string;
    overdue: boolean;
    priority: 'high' | 'medium' | 'low' | null;
    /** Who it is for (family member names). */
    people: string[];
}

export interface BriefingPantryItem {
    id: string;
    name: string;
    /** YYYY-MM-DD */
    expiresOn: string;
    /** 0 today, 1 tomorrow, 2 the day after. */
    daysLeft: number;
    quantity: number | null;
    unit: string | null;
    location: string | null;
}

/** The sky of the day, from the WMO weather code. */
export type BriefingSky =
    | 'clear'
    | 'mostly_clear'
    | 'partly_cloudy'
    | 'cloudy'
    | 'fog'
    | 'drizzle'
    | 'rain'
    | 'showers'
    | 'thunderstorm'
    | 'snow';

/** Today at home. Metric, as read: the screens convert to the household's units. */
export interface BriefingWeather {
    date: string;
    sky: BriefingSky;
    weatherCode: number;
    tempMaxC: number;
    tempMinC: number;
    rainChancePct: number;
    rainMm: number;
    windMaxKmh: number;
    windGustKmh: number | null;
    /** Where the wind comes from, degrees clockwise from north. */
    windDirectionDeg: number | null;
    uvIndexMax: number | null;
}

/** The best wind-sheltered favourite beach on the next good beach day. */
export interface BriefingBeach {
    id: string;
    name: string;
    region: string | null;
    shelter: WindShelter;
    verdict: BeachVerdictLevel | null;
    crowd: CrowdLevel;
}

export interface BriefingBeachDay {
    /** YYYY-MM-DD: the next good beach day for the household's criteria. */
    date: string;
    tempMaxC: number;
    rainChancePct: number;
    windMaxKmh: number;
    uvIndexMax: number | null;
    waterQuality: WaterQualityStatus;
    /** Null when no favourite is sheltered from that day's wind (or none is saved). */
    beach: BriefingBeach | null;
    /** How many favourite beaches the household has. */
    favourites: number;
}

export interface BriefingRoutineItem {
    id: string;
    routineId: string;
    name: string;
    category: RoutineCategory;
    scheduleType: RoutineScheduleType;
    slotKey: RoutineSlotKey;
    dueByTime: string | null;
    overdue: boolean;
}

export interface BriefingBinNight {
    collectionDate: string;
    putOutDate: string;
    phase: BinNightPhase;
    bins: Array<{ id: string; name: string; lidColor: BinLidColor }>;
    binsOut: boolean;
}

/** Where the summary came from, and why when it is not Gemini's. */
export type BriefingAiStatus =
    /** The household did not ask for it. */
    | 'off'
    | 'ok'
    /** No Gemini key on the server or in the family's AI settings. */
    | 'not_configured'
    | 'rate_limited'
    /** Offline, refused, or an answer that could not be used. */
    | 'unavailable'
    /** Being written: the plain summary stands in, and the screens hear when it is ready. */
    | 'pending';

export interface BriefingSummary {
    /** One or two sentences. */
    text: string;
    source: 'ai' | 'plain';
    ai: BriefingAiStatus;
}

/** GET /api/circe/briefing/today */
export interface MorningBriefing {
    /** Today at home, YYYY-MM-DD. */
    date: string;
    timeZone: string;
    generatedAt: string;
    calendar: { status: BriefingSectionStatus; events: BriefingEvent[]; more: number };
    tasks: { status: BriefingSectionStatus; items: BriefingTask[]; dueToday: number; overdue: number; more: number };
    pantry: { status: BriefingSectionStatus; items: BriefingPantryItem[]; more: number };
    weather: { status: BriefingSectionStatus; today: BriefingWeather | null };
    /** `empty`: no good beach day in the forecast. */
    beachDay: { status: BriefingSectionStatus; next: BriefingBeachDay | null; todayIsOver: boolean };
    routines?: {
        status: BriefingSectionStatus;
        pendingPinned: BriefingRoutineItem[];
        pendingCount: number;
        overdueCount: number;
        more: number;
        binNight: BriefingBinNight | null;
    };
    summary: BriefingSummary;
    /** What the day's push says (title at most 30 characters, body at most 140). */
    push: { title: string; body: string };
    /** Somebody tapped "Dismiss for today" on the Kiosk. */
    dismissedToday: boolean;
}

export interface MorningBriefingResponse {
    briefing: MorningBriefing;
    settings: MorningBriefingSettings;
}

/** POST /api/circe/briefing/test-push */
export interface BriefingTestPushRequest {
    /** This device's push subscription: the test goes to it alone. */
    endpoint: string;
}

export interface BriefingTestPushResult {
    delivered: number;
    title: string;
    body: string;
}

export type BriefingTestPushError =
    /** VAPID keys are not set on the server. */
    | 'push_not_configured'
    /** This device has no push subscription for the household. */
    | 'not_subscribed'
    /** The push service refused or did not answer. */
    | 'push_failed';
