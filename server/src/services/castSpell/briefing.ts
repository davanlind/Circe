// Cast a Spell: get_morning_briefing, the day at a glance ("Give me my
// morning briefing", "What does today look like?"). The same briefing as the
// Kiosk card and the daily push, read through the chat's read-only handle,
// without asking Gemini a second time: Circe words it in the conversation.

import type { MorningBriefing } from '@openfamily/shared';
import { buildBriefing } from '../briefing/build';
import { compact } from './compact';
import type { CastContext } from './readTools';

const CANNOT_READ = 'cannot be read right now';

const SECTION_NAMES: Record<'calendar' | 'tasks' | 'pantry' | 'weather' | 'beachDay', string> = {
    calendar: 'calendar',
    tasks: 'to-dos',
    pantry: 'pantry',
    weather: 'weather',
    beachDay: 'beach day',
};

const sectionsOf = (briefing: MorningBriefing) => ({
    calendar: briefing.calendar.status,
    tasks: briefing.tasks.status,
    pantry: briefing.pantry.status,
    weather: briefing.weather.status,
    beachDay: briefing.beachDay.status,
});

/** The briefing as the chat reads it: metric, compact, with what is left out said plainly. */
export const briefingForChat = (briefing: MorningBriefing, enabled: boolean): Record<string, unknown> => {
    const statuses = sectionsOf(briefing);
    const leftOut = (Object.keys(statuses) as Array<keyof typeof statuses>).filter((key) => statuses[key] === 'off');
    const { calendar, tasks, pantry, weather, beachDay } = briefing;
    const next = beachDay.next;
    return compact({
        units: 'Temperatures in °C, wind in km/h, rain in mm.',
        date: briefing.date,
        summary: briefing.summary.text,
        briefing_note: enabled ? null : 'The household has switched the Morning Briefing off (Kiosk card and push), but it can still be read here.',
        events: calendar.status === 'ok'
            ? calendar.events.map((event) => compact({
                title: event.title,
                time: event.allDay ? 'all day' : event.start.slice(11, 16),
                ends: event.end && !event.allDay && event.end.slice(0, 10) === briefing.date ? event.end.slice(11, 16) : null,
                location: event.location,
                people: event.people.map((person) => person.name),
                birthday: event.birthday ? true : null,
            }))
            : calendar.status === 'empty' ? 'nothing on the calendar today' : calendar.status === 'unavailable' ? CANNOT_READ : null,
        more_events: calendar.more || null,
        todos: tasks.status === 'ok'
            ? {
                due_today: tasks.dueToday,
                overdue: tasks.overdue,
                items: tasks.items.map((task) => compact({
                    title: task.title,
                    due: task.dueDate,
                    overdue: task.overdue ? true : null,
                    priority: task.priority,
                    people: task.people,
                })),
                more: tasks.more || null,
            }
            : tasks.status === 'empty' ? 'no to-dos due today or overdue' : tasks.status === 'unavailable' ? CANNOT_READ : null,
        use_soon: pantry.status === 'ok'
            ? pantry.items.map((item) => compact({
                name: item.name,
                expires_on: item.expiresOn,
                quantity: item.quantity,
                unit: item.unit,
                location: item.location,
            }))
            : pantry.status === 'empty' ? 'nothing in the pantry expires within 48 hours' : pantry.status === 'unavailable' ? CANNOT_READ : null,
        more_use_soon: pantry.more || null,
        weather_today: weather.status === 'ok' && weather.today
            ? compact({
                sky: weather.today.sky,
                high_c: weather.today.tempMaxC,
                low_c: weather.today.tempMinC,
                rain_chance_pct: weather.today.rainChancePct,
                rain_mm: weather.today.rainMm,
                wind_max_kmh: weather.today.windMaxKmh,
                wind_gust_kmh: weather.today.windGustKmh,
                uv_max: weather.today.uvIndexMax,
            })
            : weather.status === 'unavailable' ? CANNOT_READ : null,
        next_good_beach_day: beachDay.status === 'ok' && next
            ? compact({
                date: next.date,
                top_c: next.tempMaxC,
                rain_chance_pct: next.rainChancePct,
                wind_max_kmh: next.windMaxKmh,
                uv_max: next.uvIndexMax,
                water_quality: next.waterQuality,
                best_sheltered_favourite: next.beach
                    ? compact({ name: next.beach.name, region: next.beach.region, wind_shelter: next.beach.shelter, verdict: next.beach.verdict, crowd: next.beach.crowd })
                    : next.favourites > 0 ? 'no favourite beach is sheltered from that day\'s wind' : 'no favourite beaches saved yet',
            })
            : beachDay.status === 'empty' ? 'no good beach day in the forecast' : beachDay.status === 'unavailable' ? CANNOT_READ : null,
        bin_night: briefing.routines?.status === 'ok' && briefing.routines.binNight
            ? compact({
                phase: briefing.routines.binNight.phase,
                collection_date: briefing.routines.binNight.collectionDate,
                bins_out: briefing.routines.binNight.binsOut,
                bins: briefing.routines.binNight.bins.map((b) => `${b.name} (${b.lidColor})`),
            })
            : null,
        pending_pinned_routines: briefing.routines?.status === 'ok' && briefing.routines.pendingCount > 0
            ? compact({
                pending_count: briefing.routines.pendingCount,
                overdue_count: briefing.routines.overdueCount,
                items: briefing.routines.pendingPinned.map((item) => compact({
                    name: item.name,
                    category: item.category,
                    slot: item.slotKey,
                    due_by: item.dueByTime,
                    overdue: item.overdue ? true : null,
                })),
                more: briefing.routines.more || null,
            })
            : null,
        left_out: leftOut.length > 0 ? leftOut.map((key) => SECTION_NAMES[key]) : null,
        left_out_note: leftOut.length > 0 ? 'The household leaves these out of its briefing (Settings > Morning Briefing). Use the other tools if the person asks about them.' : null,
    });
};

export const readMorningBriefing = async (context: CastContext): Promise<Record<string, unknown>> => {
    const { briefing, settings } = await buildBriefing(context.familyId, { now: context.now, run: context.read });
    return briefingForChat(briefing, settings.enabled);
};
