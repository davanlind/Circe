// Circe Morning Briefing: the words. Pure functions, no database and no
// network: the plain summary (the instant answer whenever Gemini is off or
// cannot answer), and the day's push, cut to what iOS and Android show in full.
//
// Written in Australian English (AGENTS.md household defaults), in the
// household's units: the screens translate the briefing's facts themselves,
// but a push and a summary are sentences, made once on the server.

import type { BriefingSky, HouseholdUnits, MorningBriefing } from '@openfamily/shared';

/** iOS shows about this much of a title on the lock screen; Android a little more. */
export const PUSH_TITLE_MAX = 30;
/** iOS shows four lines of body on a lock screen banner, Android two to six. */
export const PUSH_BODY_MAX = 140;

// ─── Cutting text to fit ─────────────────────────────────────────────────────

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter('en', { granularity: 'grapheme' })
    : null;

/** The characters a person sees: an emoji with its modifiers is one, never split. */
const graphemes = (text: string): string[] =>
    (segmenter ? Array.from(segmenter.segment(text), (part) => part.segment) : Array.from(text));

export const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * The text in at most `max` UTF-16 code units (so also at most `max` code
 * points and characters, whichever way a platform counts), cut between words
 * where it can and never inside a character, ending with "…" when cut.
 */
export const fitText = (text: string, max: number): string => {
    const clean = squash(text);
    if (clean.length <= max) return clean;
    if (max <= 1) return max === 1 ? '…' : '';
    const room = max - 1;
    let kept = '';
    for (const part of graphemes(clean)) {
        if (kept.length + part.length > room) break;
        kept += part;
    }
    // Back to the last space (unless the cut already falls between words, or
    // backing up would throw most of the text away).
    const space = kept.lastIndexOf(' ');
    if (clean.charAt(kept.length) !== ' ' && space >= room * 0.6) kept = kept.slice(0, space);
    return `${kept.replace(/[\s,;:·–-]+$/u, '')}…`;
};

// ─── Units ───────────────────────────────────────────────────────────────────

const KMH_PER_KNOT = 1.852;
const MPH_PER_KMH = 0.621371;

export const temperatureText = (celsius: number, units: Pick<HouseholdUnits, 'temperature'>): string =>
    `${Math.round(units.temperature === 'fahrenheit' ? (celsius * 9) / 5 + 32 : celsius)}°`;

export const windText = (kmh: number, units: Pick<HouseholdUnits, 'speed'>): string => {
    switch (units.speed) {
        case 'kt': return `${Math.round(kmh / KMH_PER_KNOT)} kt`;
        case 'mph': return `${Math.round(kmh * MPH_PER_KMH)} mph`;
        default: return `${Math.round(kmh)} km/h`;
    }
};

/** "9:30 am" or "09:30", from a wall-clock "HH:mm". */
export const clockText = (hhmm: string, units: Pick<HouseholdUnits, 'clock'>): string => {
    const [hours, minutes] = hhmm.split(':').map(Number);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return hhmm;
    if (units.clock === '24h') return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    const half = hours < 12 ? 'am' : 'pm';
    const hour = hours % 12 === 0 ? 12 : hours % 12;
    return minutes === 0 ? `${hour} ${half}` : `${hour}:${String(minutes).padStart(2, '0')} ${half}`;
};

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const weekdayIndex = (day: string): number => {
    const [year, month, date] = day.split('-').map(Number);
    return (new Date(Date.UTC(year, month - 1, date)).getUTCDay() + 6) % 7;
};
export const weekdayOf = (day: string): string => WEEKDAYS[weekdayIndex(day)];

/** "Thu 4 Dec", or "Thu Dec 4" where the month comes first. */
export const shortDate = (day: string, units: Pick<HouseholdUnits, 'dateOrder'>): string => {
    const [, month, date] = day.split('-').map(Number);
    const weekday = weekdayOf(day).slice(0, 3);
    return units.dateOrder === 'DMY' ? `${weekday} ${date} ${MONTHS[month - 1]}` : `${weekday} ${MONTHS[month - 1]} ${date}`;
};

const daysBetween = (from: string, to: string): number => {
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
};

/** "today", "tomorrow", "Saturday" (within the week) or "Sat 13 Dec". */
export const whenText = (day: string, today: string, units: Pick<HouseholdUnits, 'dateOrder'>): string => {
    const days = daysBetween(today, day);
    if (days === 0) return 'today';
    if (days === 1) return 'tomorrow';
    return days > 1 && days < 7 ? weekdayOf(day) : shortDate(day, units);
};

// ─── The sky ─────────────────────────────────────────────────────────────────

/** WMO weather code (Open-Meteo) to the sky of the day. */
export const skyOf = (code: number): BriefingSky => {
    if (code === 0) return 'clear';
    if (code === 1) return 'mostly_clear';
    if (code === 2) return 'partly_cloudy';
    if (code === 45 || code === 48) return 'fog';
    if (code >= 51 && code <= 57) return 'drizzle';
    if ((code >= 61 && code <= 67)) return 'rain';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
    if (code >= 80 && code <= 82) return 'showers';
    if (code >= 95 && code <= 99) return 'thunderstorm';
    return 'cloudy';
};

export const SKY_WORDS: Record<BriefingSky, string> = {
    clear: 'Sunny',
    mostly_clear: 'Mostly sunny',
    partly_cloudy: 'Partly cloudy',
    cloudy: 'Cloudy',
    fog: 'Foggy',
    drizzle: 'Drizzle',
    rain: 'Rain',
    showers: 'Showers',
    thunderstorm: 'Storms',
    snow: 'Snow',
};

/** Worth saying: a chance of rain from this much, wind from this much. */
const RAIN_WORTH_SAYING_PCT = 20;
const WIND_WORTH_SAYING_KMH = 30;
const UV_WORTH_SAYING = 8;

// ─── The plain summary ───────────────────────────────────────────────────────

type Facts = Pick<MorningBriefing, 'date' | 'calendar' | 'tasks' | 'pantry' | 'weather' | 'beachDay' | 'routines'>;

const capitalise = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

/** "a, b and c" */
export const listText = (items: readonly string[]): string =>
    (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

const eventTime = (start: string, allDay: boolean, today: string, units: Pick<HouseholdUnits, 'clock'>): string | null =>
    (allDay || start.slice(0, 10) !== today ? null : clockText(start.slice(11, 16), units));

const weatherSentence = (weather: Facts['weather'], units: HouseholdUnits): string | null => {
    const day = weather.today;
    if (weather.status !== 'ok' || !day) return null;
    const parts = [`${SKY_WORDS[day.sky]}, ${temperatureText(day.tempMaxC, units)} with a low of ${temperatureText(day.tempMinC, units)}`];
    if (day.rainChancePct >= RAIN_WORTH_SAYING_PCT) parts.push(`${day.rainChancePct}% chance of rain`);
    if (day.windMaxKmh >= WIND_WORTH_SAYING_KMH) parts.push(`wind to ${windText(day.windMaxKmh, units)}`);
    if (day.uvIndexMax !== null && day.uvIndexMax >= UV_WORTH_SAYING) parts.push(`UV ${Math.round(day.uvIndexMax)}`);
    return `${parts.join(', ')}.`;
};

const short = (text: string, max = 40): string => fitText(text, max);

const calendarClause = (facts: Facts, units: HouseholdUnits): string | null => {
    const { calendar } = facts;
    if (calendar.status === 'empty') return 'nothing on the calendar';
    if (calendar.status !== 'ok' || calendar.events.length === 0) return null;
    const total = calendar.events.length + calendar.more;
    const first = calendar.events.find((event) => eventTime(event.start, event.allDay, facts.date, units)) ?? calendar.events[0];
    const time = eventTime(first.start, first.allDay, facts.date, units);
    const named = time ? `${short(first.title)} at ${time}` : short(first.title);
    return total === 1 ? named : `${plural(total, 'event', 'events')}, first ${named}`;
};

const tasksClause = (tasks: Facts['tasks']): string | null => {
    if (tasks.status !== 'ok') return null;
    const due = tasks.dueToday + tasks.overdue;
    if (due === 0) return null;
    if (tasks.dueToday === 0) return plural(tasks.overdue, 'overdue to-do', 'overdue to-dos');
    return tasks.overdue > 0
        ? `${plural(due, 'to-do', 'to-dos')} due (${tasks.overdue} overdue)`
        : `${plural(due, 'to-do', 'to-dos')} due`;
};

const pantryClause = (pantry: Facts['pantry']): string | null => {
    if (pantry.status !== 'ok' || pantry.items.length === 0) return null;
    const total = pantry.items.length + pantry.more;
    const names = pantry.items.slice(0, 2).map((item) => short(item.name, 24).toLowerCase());
    return total > 2 ? `use up ${names.join(', ')} and ${total - 2} more` : `use up ${listText(names)}`;
};

const beachClause = (facts: Facts, units: HouseholdUnits): string | null => {
    const next = facts.beachDay.next;
    if (facts.beachDay.status !== 'ok' || !next) return null;
    const when = whenText(next.date, facts.date, units);
    return next.beach
        ? `${when} looks good for the beach at ${short(next.beach.name, 30)}`
        : `${when} looks good for the beach`;
};

const binNightClause = (routines: Facts['routines']): string | null => {
    if (routines?.status !== 'ok' || !routines.binNight || routines.binNight.binsOut) return null;
    const { phase, bins } = routines.binNight;
    if (bins.length === 0) return null;
    const names = listText(bins.map((bin) => short(bin.name, 22)));
    const noun = bins.length === 1 ? 'bin' : 'bins';
    if (phase === 'collection_today') return `${names} ${noun} collected today`;
    if (phase === 'tonight' || phase === 'tonight_evening') return `put ${names} ${noun} out tonight`;
    if (phase === 'tomorrow_night') return `bin night tomorrow (${names})`;
    return null;
};

const routinesClause = (routines: Facts['routines']): string | null => {
    if (routines?.status !== 'ok' || routines.pendingCount === 0) return null;
    const first = routines.pendingPinned[0];
    if (routines.pendingCount === 1 && first) {
        return `1 pinned routine left (${short(first.name, 28)}${first.overdue ? ', past due' : ''})`;
    }
    return routines.overdueCount > 0
        ? `${routines.pendingCount} pinned routines left (${routines.overdueCount} past due)`
        : `${routines.pendingCount} pinned routines left`;
};

/**
 * One or two sentences from the facts alone: the weather, then the day.
 * Always ready at once, so a briefing never waits for Gemini.
 */
export const plainSummary = (facts: Facts, units: HouseholdUnits): string => {
    const sections = [facts.calendar, facts.tasks, facts.pantry, facts.weather, facts.beachDay];
    if (sections.every((section) => section.status === 'off')) return 'Every part of the briefing is switched off in Settings.';

    const weather = weatherSentence(facts.weather, units);
    const calendar = calendarClause(facts, units);
    const busy = [
        facts.calendar.status === 'ok' ? calendar : null,
        tasksClause(facts.tasks),
        binNightClause(facts.routines),
        routinesClause(facts.routines),
        pantryClause(facts.pantry),
        beachClause(facts, units),
    ]
        .filter((clause): clause is string => Boolean(clause));
    let day: string | null;
    if (busy.length > 0) {
        day = `${capitalise(listText(facts.calendar.status === 'empty' ? ['nothing on the calendar', ...busy] : busy))}.`;
    } else {
        // Nothing to do: say what was looked at and found clear.
        const clear = [
            facts.calendar.status === 'empty' ? 'nothing on the calendar' : null,
            facts.tasks.status === 'empty' ? 'no to-dos due' : null,
            facts.pantry.status === 'empty' ? 'nothing to use up' : null,
        ].filter((part): part is string => Boolean(part));
        day = clear.length > 0 ? `A quiet day: ${listText(clear)}.` : null;
    }
    if (weather || day) return [weather, day].filter(Boolean).join(' ');
    return sections.some((section) => section.status === 'unavailable')
        ? 'The briefing cannot be read right now. Try again in a moment.'
        : 'Nothing to report today.';
};

// ─── The push ────────────────────────────────────────────────────────────────

/** "Morning briefing · Thu 4 Dec": at most 30 characters. */
export const pushTitle = (date: string, units: Pick<HouseholdUnits, 'dateOrder'>): string =>
    fitText(`Morning briefing · ${shortDate(date, units)}`, PUSH_TITLE_MAX);

/** The facts, shortest first-to-drop last, joined while they fit in 140 characters. */
const compactParts = (facts: Facts, units: HouseholdUnits): string[] => {
    const parts: string[] = [];
    const day = facts.weather.today;
    if (facts.weather.status === 'ok' && day) {
        const rain = day.rainChancePct >= RAIN_WORTH_SAYING_PCT ? `, ${day.rainChancePct}% rain` : '';
        parts.push(`${temperatureText(day.tempMaxC, units)}/${temperatureText(day.tempMinC, units)} ${SKY_WORDS[day.sky].toLowerCase()}${rain}`);
    }
    const { calendar } = facts;
    if (calendar.status === 'ok' && calendar.events.length > 0) {
        const total = calendar.events.length + calendar.more;
        const first = calendar.events.find((event) => eventTime(event.start, event.allDay, facts.date, units)) ?? calendar.events[0];
        const time = eventTime(first.start, first.allDay, facts.date, units);
        const named = `${time ? `${time} ` : ''}${short(first.title, 32)}`;
        parts.push(total === 1 ? named : `${total} events, first ${named}`);
    } else if (calendar.status === 'empty') {
        parts.push('No events');
    }
    const tasks = tasksClause(facts.tasks);
    if (tasks) parts.push(capitalise(tasks));
    if (facts.routines?.status === 'ok') {
        const bin = facts.routines.binNight;
        if (bin && !bin.binsOut && bin.bins.length > 0) {
            const names = bin.bins.map((b) => short(b.name, 14)).join(', ');
            const prefix = bin.phase === 'collection_today'
                ? 'Bins today'
                : bin.phase === 'tomorrow_night'
                    ? 'Bins tomorrow'
                    : 'Bins tonight';
            parts.push(`${prefix}: ${names}`);
        }
        if (facts.routines.pendingCount > 0) {
            parts.push(plural(facts.routines.pendingCount, 'routine left', 'routines left'));
        }
    }
    if (facts.pantry.status === 'ok' && facts.pantry.items.length > 0) {
        const total = facts.pantry.items.length + facts.pantry.more;
        const names = facts.pantry.items.slice(0, 2).map((item) => short(item.name, 20).toLowerCase()).join(', ');
        parts.push(`Use soon: ${names}${total > 2 ? ` +${total - 2}` : ''}`);
    }
    const next = facts.beachDay.next;
    if (facts.beachDay.status === 'ok' && next) {
        const when = capitalise(whenText(next.date, facts.date, units));
        parts.push(next.beach ? `Beach: ${when}, ${short(next.beach.name, 24)}` : `Beach: ${when}`);
    }
    return parts;
};

export const compactPushBody = (facts: Facts, units: HouseholdUnits): string => {
    const parts = compactParts(facts, units);
    if (parts.length === 0) return fitText(plainSummary(facts, units), PUSH_BODY_MAX);
    let body = '';
    for (const part of parts) {
        const next = body ? `${body} · ${part}` : part;
        if (next.length > PUSH_BODY_MAX) break;
        body = next;
    }
    // A first part longer than the whole body: cut it rather than send nothing.
    return body || fitText(parts[0], PUSH_BODY_MAX);
};

/**
 * The push: the title, and Gemini's summary when it is ready and fits whole,
 * else the facts. Never longer than the limits, whatever the household wrote
 * in its event titles.
 */
export const pushText = (
    facts: Facts,
    units: HouseholdUnits,
    summary: { text: string; source: 'ai' | 'plain' },
): { title: string; body: string } => {
    const ai = squash(summary.text);
    const body = summary.source === 'ai' && ai && ai.length <= PUSH_BODY_MAX ? ai : compactPushBody(facts, units);
    return { title: pushTitle(facts.date, units), body: fitText(body, PUSH_BODY_MAX) };
};
