// The static demo's Circe Morning Briefing (mirrors server/src/routes/briefing.ts):
// today's briefing built from the demo's own calendar, to-dos and pantry, the
// demo week's weather and its Next Good Beach Day. The summary is the plain
// one (the demo has no Gemini), and a test push only says what it would send.
import type {
    BriefingBeachDay,
    BriefingEvent,
    BriefingPantryItem,
    BriefingSectionStatus,
    BriefingSky,
    BriefingTask,
    BriefingWeather,
    MorningBriefing,
    MorningBriefingResponse,
    MorningBriefingSettings,
} from '@openfamily/shared';
import { demoBeachOverview, demoForecast } from './spells';
import { demoBriefingRoutines } from './routines';

type Json = Record<string, unknown>;
const ok = <T,>(data: T) => ({ success: true, data });

const LIST_CAP = 8;

const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (date: Date): string => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dayOffset = (offset: number): string => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    return localDay(date);
};
const daysBetween = (from: string, to: string): number =>
    Math.round((new Date(`${to}T12:00:00`).getTime() - new Date(`${from}T12:00:00`).getTime()) / 86_400_000);

let settings: MorningBriefingSettings = {
    enabled: true,
    sendTime: '07:00',
    includeCalendar: true,
    includeTasks: true,
    includePantry: true,
    includeWeather: true,
    includeBeachDay: true,
    pushEnabled: true,
    aiSummaryEnabled: false,
    lastSentDate: dayOffset(0),
    timeZone: 'Australia/Melbourne',
};
let dismissedDate: string | null = null;

const skyOf = (code: number): BriefingSky => {
    if (code === 0) return 'clear';
    if (code === 1) return 'mostly_clear';
    if (code === 2) return 'partly_cloudy';
    if (code === 45 || code === 48) return 'fog';
    if (code >= 51 && code <= 57) return 'drizzle';
    if (code >= 61 && code <= 67) return 'rain';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    if (code >= 80 && code <= 82) return 'showers';
    if (code >= 95 && code <= 99) return 'thunderstorm';
    return 'cloudy';
};

const SKY_WORDS: Record<BriefingSky, string> = {
    clear: 'sunny', mostly_clear: 'mostly sunny', partly_cloudy: 'partly cloudy', cloudy: 'cloudy', fog: 'foggy',
    drizzle: 'drizzly', rain: 'rainy', showers: 'showery', thunderstorm: 'stormy', snow: 'snowy',
};

const PRIORITY: Record<string, BriefingTask['priority']> = { Haute: 'high', Moyenne: 'medium', Basse: 'low' };

const section = <T,>(include: boolean, items: T[]): { status: BriefingSectionStatus; items: T[]; more: number } =>
    (!include ? { status: 'off', items: [], more: 0 }
        : { status: items.length > 0 ? 'ok' : 'empty', items: items.slice(0, LIST_CAP), more: Math.max(0, items.length - LIST_CAP) });

const nameOf = (member: unknown): string => String((member as Json | null)?.name ?? '');

const eventsToday = (appointments: Json[], today: string): BriefingEvent[] => appointments
    .filter((event) => String(event.start_time ?? '').slice(0, 10) <= today && String(event.end_time ?? event.start_time ?? '').slice(0, 10) >= today)
    .map((event) => {
        const start = String(event.start_time).slice(0, 16);
        const members = Array.isArray(event.family_members_data) ? event.family_members_data as Json[] : [];
        return {
            id: String(event.id),
            title: String(event.title ?? ''),
            start,
            end: event.end_time ? String(event.end_time).slice(0, 16) : null,
            allDay: Boolean(event.is_all_day) || start.slice(0, 10) < today,
            location: (event.location as string | undefined) ?? null,
            people: members.map((member) => ({ name: nameOf(member), color: (member.color as string | undefined) ?? null })),
            birthday: false,
        };
    })
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));

const tasksDue = (tasks: Json[], today: string): BriefingTask[] => tasks
    .filter((task) => !task.is_completed && typeof task.due_date === 'string' && task.due_date.slice(0, 10) <= today)
    .map((task) => {
        const dueDate = String(task.due_date).slice(0, 10);
        const members = Array.isArray(task.assigned_to_members) ? task.assigned_to_members : [];
        return {
            id: String(task.id),
            title: String(task.title ?? ''),
            dueDate,
            overdue: dueDate < today,
            priority: PRIORITY[String(task.priority)] ?? null,
            people: members.map(nameOf).filter(Boolean),
        };
    })
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.dueDate.localeCompare(b.dueDate));

const pantrySoon = (pantry: Json[], today: string): BriefingPantryItem[] => pantry
    .filter((item) => typeof item.expires_on === 'string' && item.expires_on >= today && daysBetween(today, item.expires_on) <= 2)
    .filter((item) => item.quantity === null || item.quantity === undefined || Number(item.quantity) > 0)
    .map((item) => ({
        id: String(item.id),
        name: String(item.name ?? ''),
        expiresOn: String(item.expires_on),
        daysLeft: daysBetween(today, String(item.expires_on)),
        quantity: item.quantity === null || item.quantity === undefined ? null : Number(item.quantity),
        unit: (item.unit as string | null) ?? null,
        location: (item.location as string | null) ?? null,
    }))
    .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));

const weatherToday = (): BriefingWeather | null => {
    const day = demoForecast().days[0];
    if (!day) return null;
    return {
        date: day.date,
        sky: skyOf(day.weatherCode ?? 3),
        weatherCode: day.weatherCode ?? 3,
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

const nextBeachDay = (): BriefingBeachDay | null => {
    const overview = demoBeachOverview();
    if (!overview.nextDay || !overview.next) return null;
    const { day, waterQuality } = overview.nextDay;
    const top = overview.next.beaches.find((entry) => (entry.shelter === 'sheltered' || entry.shelter === 'calm') && entry.verdict?.level !== 'poor')
        ?? overview.next.beaches.find((entry) => entry.shelter === 'sheltered')
        ?? null;
    return {
        date: day.date,
        tempMaxC: day.tempMaxC,
        rainChancePct: day.rainChancePct,
        windMaxKmh: day.windMaxKmh,
        uvIndexMax: day.uvIndexMax,
        waterQuality,
        beach: top ? {
            id: top.beach.id,
            name: top.beach.name,
            region: top.beach.region,
            // Only a sheltered or calm beach is picked.
            shelter: top.shelter === 'calm' ? 'calm' : 'sheltered',
            verdict: top.verdict?.level ?? null,
            crowd: top.crowd,
        } : null,
        favourites: overview.next.beaches.length,
    };
};

const shortDate = (day: string): string =>
    new Date(`${day}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/,/g, '');

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const demoBriefing = (store: { appointments: Json[]; tasks: Json[]; pantry: Json[] }, pantryOn: boolean): MorningBriefing => {
    const today = dayOffset(0);
    const calendar = section(settings.includeCalendar, eventsToday(store.appointments, today));
    const tasks = section(settings.includeTasks, tasksDue(store.tasks, today));
    const pantry = section(settings.includePantry && pantryOn, pantrySoon(store.pantry, today));
    const weather = settings.includeWeather ? weatherToday() : null;
    const beach = settings.includeBeachDay ? nextBeachDay() : null;
    const routines = demoBriefingRoutines();
    const routinesStatus: BriefingSectionStatus = routines.pendingPinned.length > 0 || routines.binNight ? 'ok' : 'empty';

    const allTasks = settings.includeTasks ? tasksDue(store.tasks, today) : [];
    const overdue = allTasks.filter((task) => task.overdue).length;
    const parts = [
        calendar.status === 'ok' ? count(calendar.items.length + calendar.more, 'event', 'events') : null,
        tasks.status === 'ok' ? `${count(allTasks.length, 'to-do', 'to-dos')} due${overdue ? ` (${overdue} overdue)` : ''}` : null,
        routines.binNight && !routines.binNight.binsOut ? `put ${routines.binNight.bins.map((b) => b.name).join(' and ')} bins out tonight` : null,
        routines.pendingPinned.length > 0 ? `${count(routines.pendingPinned.length, 'pinned routine', 'pinned routines')} left` : null,
        pantry.status === 'ok' ? `${count(pantry.items.length + pantry.more, 'pantry item', 'pantry items')} to use soon` : null,
        beach ? `next beach day ${beach.date === today ? 'today' : `on ${new Date(`${beach.date}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'long' })}`}${beach.beach ? ` at ${beach.beach.name}` : ''}` : null,
    ].filter((part): part is string => Boolean(part));
    const weatherText = weather ? `${SKY_WORDS[weather.sky][0].toUpperCase()}${SKY_WORDS[weather.sky].slice(1)}, ${Math.round(weather.tempMaxC)}° and a low of ${Math.round(weather.tempMinC)}°.` : '';
    const dayText = parts.length > 0 ? `${parts.join(', ').replace(/, ([^,]*)$/, ' and $1')}.` : 'A quiet day.';
    const allOff = [settings.includeCalendar, settings.includeTasks, settings.includePantry && pantryOn, settings.includeWeather, settings.includeBeachDay].every((on) => !on);
    const text = allOff ? 'Every part of the briefing is switched off in Settings.' : `${weatherText} ${dayText[0].toUpperCase()}${dayText.slice(1)}`.trim();
    const body = text.length <= 140 ? text : `${text.slice(0, 139).replace(/\s+\S*$/, '')}…`;

    return {
        date: today,
        timeZone: settings.timeZone,
        generatedAt: new Date().toISOString(),
        calendar: { status: calendar.status, events: calendar.items, more: calendar.more },
        tasks: {
            status: tasks.status,
            items: tasks.items,
            dueToday: allTasks.length - overdue,
            overdue,
            more: tasks.more,
        },
        pantry: { status: pantry.status, items: pantry.items, more: pantry.more },
        weather: { status: !settings.includeWeather ? 'off' : weather ? 'ok' : 'unavailable', today: weather },
        beachDay: { status: !settings.includeBeachDay ? 'off' : beach ? 'ok' : 'empty', next: beach, todayIsOver: new Date().getHours() >= 17 },
        routines: {
            status: routinesStatus,
            pendingPinned: routines.pendingPinned.slice(0, LIST_CAP),
            pendingCount: routines.pendingPinned.length,
            overdueCount: routines.pendingPinned.filter((i) => i.overdue).length,
            more: Math.max(0, routines.pendingPinned.length - LIST_CAP),
            binNight: routines.binNight,
        },
        summary: { text, source: 'plain', ai: settings.aiSummaryEnabled ? 'not_configured' : 'off' },
        push: { title: `Morning briefing · ${shortDate(today)}`.slice(0, 30), body },
        dismissedToday: dismissedDate === today,
    };
};

const EDITABLE = ['enabled', 'sendTime', 'includeCalendar', 'includeTasks', 'includePantry', 'includeWeather', 'includeBeachDay', 'pushEnabled', 'aiSummaryEnabled'] as const;

/** /api/circe/briefing/... in the demo; undefined for any other path. */
export function demoBriefingApi(
    method: string,
    path: string,
    body: Json,
    store: { appointments: Json[]; tasks: Json[]; pantry: Json[] },
    pantryOn: boolean,
): unknown {
    if (!path.startsWith('/api/circe/briefing/')) return undefined;
    const part = path.slice('/api/circe/briefing/'.length);

    if (part === 'today' && method === 'GET') {
        const answer: MorningBriefingResponse = { briefing: demoBriefing(store, pantryOn), settings };
        return ok(answer);
    }
    if (part === 'settings' && method === 'GET') return ok(settings);
    if (part === 'settings' && method === 'PUT') {
        const next = { ...settings };
        for (const key of EDITABLE) {
            if (body[key] !== undefined) (next as Record<string, unknown>)[key] = body[key];
        }
        settings = next;
        return ok(settings);
    }
    if (part === 'dismiss' && method === 'POST') {
        dismissedDate = dayOffset(0);
        return ok({ dismissedDate });
    }
    if (part === 'undismiss' && method === 'POST') {
        dismissedDate = null;
        return { success: true };
    }
    if (part === 'test-push' && method === 'POST') {
        const { push } = demoBriefing(store, pantryOn);
        return ok({ delivered: 1, title: push.title, body: push.body });
    }
    return undefined;
}
