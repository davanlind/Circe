import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
    BeachDayOverview,
    BriefingEvent,
    BriefingPantryItem,
    BriefingTask,
    BriefingWeather,
    MorningBriefing,
    RankedBeach,
    SpellForecast,
} from '@openfamily/shared';

// Circe Morning Briefing without a database or the network: the gathering
// (with empty, switched-off and unreadable parts), the push's length limits,
// the once-a-day push across restarts and overlapping passes, Gemini's
// optional summary and its instant fallback, the endpoints and Cast a Spell.

const FAMILY = '11111111-1111-4111-8111-111111111111';
const MELBOURNE = 'Australia/Melbourne';
// 07:00 on Saturday 5 December 2026 in Melbourne (AEDT, UTC+11).
const SEVEN_AM = new Date('2026-12-04T20:00:00Z');
const TODAY = '2026-12-05';

const fakeDb = vi.hoisted(() => ({
    calls: [] as Array<{ text: string; params: unknown[] }>,
    log: [] as string[],
    user: { timezone: 'Australia/Melbourne' as string | null, household_prefs: null as string | null, disabled_modules: null as string | null },
    settings: null as Record<string, unknown> | null,
    tasks: [] as Array<Record<string, unknown>>,
    members: [] as Array<Record<string, unknown>>,
    pantry: [] as Array<Record<string, unknown>>,
}));

vi.mock('pg', () => {
    const rows = (list: Array<Record<string, unknown>>) => ({ rows: list, rowCount: list.length });
    const answer = async (text: string, params: unknown[] = []) => {
        fakeDb.calls.push({ text: text.replace(/\s+/g, ' ').trim(), params });
        const settings = fakeDb.settings;
        if (/FROM users u LEFT JOIN morning_briefing_settings/.test(text)) {
            return rows([{ ...fakeDb.user, has_settings: Boolean(settings), ...(settings ?? {}) }]);
        }
        if (/^\s*UPDATE morning_briefing_settings SET last_sent_date/.test(text)) {
            // The claim, as PostgreSQL runs it: one row, moved only if not already today.
            fakeDb.log.push('claim');
            const [id, day] = params as [string, string];
            if (settings && id === FAMILY && settings.enabled && settings.push_enabled
                && (settings.last_sent_date === null || String(settings.last_sent_date) < day)) {
                settings.last_sent_date = day;
                return rows([{ user_id: id }]);
            }
            return rows([]);
        }
        if (/FROM morning_briefing_settings s JOIN users u/.test(text)) {
            return rows(settings && settings.enabled && settings.push_enabled
                ? [{ user_id: FAMILY, timezone: fakeDb.user.timezone, send_time: settings.send_time, last_sent_date: settings.last_sent_date }]
                : []);
        }
        if (/^\s*(INSERT|UPDATE)/i.test(text)) return rows([]);
        if (/FROM tasks/.test(text)) return rows(fakeDb.tasks);
        if (/FROM family_members/.test(text)) return rows(fakeDb.members);
        if (/FROM pantry_items/.test(text)) return rows(fakeDb.pantry);
        return rows([]);
    };
    class Pool {
        on() { return this; }
        async query(text: string, params?: unknown[]) { return answer(text, params); }
        async connect() { return { query: answer, release: () => undefined }; }
        async end() { /* nothing to close */ }
    }
    return { Pool, types: { setTypeParser: () => undefined }, default: { Pool } };
});

const world = vi.hoisted(() => ({
    events: [] as Array<Record<string, unknown>>,
    forecast: null as SpellForecast | null,
    beach: null as BeachDayOverview | null,
    forecastCalls: 0,
}));

vi.mock('../src/routes/appointments', async (original) => ({
    ...(await original<typeof import('../src/routes/appointments')>()),
    listAppointments: async () => world.events,
}));

vi.mock('../src/lib/spells', async (original) => ({
    ...(await original<typeof import('../src/lib/spells')>()),
    homeForecast: async () => {
        world.forecastCalls += 1;
        if (!world.forecast) throw new Error('offline');
        return world.forecast;
    },
    beachDayOverview: async () => {
        if (!world.beach) throw new Error('offline');
        return world.beach;
    },
}));

const push = vi.hoisted(() => ({
    configured: true,
    targets: 1,
    delivered: 1,
    sent: [] as Array<{ userId: string; payload: Record<string, unknown>; options: Record<string, unknown> }>,
}));

vi.mock('../src/lib/pushService', async (original) => ({
    ...(await original<typeof import('../src/lib/pushService')>()),
    isPushConfigured: () => push.configured,
    deliverPush: async (userId: string, payload: Record<string, unknown>, options: Record<string, unknown> = {}) => {
        push.sent.push({ userId, payload, options });
        return { configured: push.configured, targets: push.targets, delivered: push.delivered, failed: push.targets - push.delivered, removed: 0 };
    },
}));

const sockets = vi.hoisted(() => ({ sent: [] as Array<{ entity: string; action: string }> }));
vi.mock('../src/lib/broadcaster', async (original) => ({
    ...(await original<typeof import('../src/lib/broadcaster')>()),
    broadcast: (_familyId: string, message: { entity: string; action: string }) => { sockets.sent.push(message); },
}));

const auth = vi.hoisted(() => ({ parent: true }));
vi.mock('../src/middleware/auth', async (original) => ({
    ...(await original<typeof import('../src/middleware/auth')>()),
    authMiddleware: (req: any, _res: any, next: () => void) => {
        req.userId = '11111111-1111-4111-8111-111111111111';
        req.actualUserId = req.userId;
        return next();
    },
    requireParent: (_req: any, res: any, next: () => void) => (auth.parent ? next() : res.status(403).json({ success: false, error: 'Parent access required' })),
}));

import { HOUSEHOLD_UNITS_DEFAULTS } from '../src/lib/householdPreferences';
import { query } from '../src/db';
import { dayInZone } from '../src/lib/timeZone';
import { AiError, AiRateLimitError } from '../src/services/ai/index';
import briefingRoutes from '../src/routes/briefing';
import { aiSummary, forgetSummaries, setSummaryAskerForTests, validateSummary } from '../src/services/briefing/aiSummary';
import {
    LIST_CAP,
    assembleBriefing,
    buildBriefing,
    gatherFacts,
    readCalendar,
    topShelteredBeach,
    type BriefingFacts,
} from '../src/services/briefing/build';
import { dueNow, runBriefingPass, summaryFor, type PassDeps } from '../src/services/briefing/scheduler';
import { SettingsUpdateSchema, TestPushSchema, saveBriefingSettings, settingsOf } from '../src/services/briefing/settings';
import { PUSH_BODY_MAX, PUSH_TITLE_MAX, fitText, plainSummary, pushText, pushTitle, skyOf } from '../src/services/briefing/text';
import { readOnly, runReadTool } from '../src/services/castSpell/readTools';
import { functionDeclarations, isReadTool } from '../src/services/castSpell/schemas';

const UNITS = { ...HOUSEHOLD_UNITS_DEFAULTS };
const app = express().use(express.json()).use('/api/circe/briefing', briefingRoutes);

// ─── Builders ────────────────────────────────────────────────────────────────

const settingsRow = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    enabled: true,
    send_time: '07:00',
    include_calendar: true,
    include_tasks: true,
    include_pantry: true,
    include_weather: true,
    include_beach_day: true,
    push_enabled: true,
    ai_summary_enabled: false,
    last_sent_date: null,
    dismissed_date: null,
    ...over,
});

const weather = (over: Partial<BriefingWeather> = {}): BriefingWeather => ({
    date: TODAY, sky: 'mostly_clear', weatherCode: 1, tempMaxC: 27, tempMinC: 15, rainChancePct: 10, rainMm: 0,
    windMaxKmh: 18, windGustKmh: 30, windDirectionDeg: 20, uvIndexMax: 9, ...over,
});

const event = (n: number, over: Partial<BriefingEvent> = {}): BriefingEvent => ({
    id: `e${n}`, title: `Event ${n}`, start: `${TODAY}T${String(8 + n).padStart(2, '0')}:00`, end: null,
    allDay: false, location: null, people: [], birthday: false, ...over,
});

const task = (n: number, over: Partial<BriefingTask> = {}): BriefingTask => ({
    id: `t${n}`, title: `To-do ${n}`, dueDate: TODAY, overdue: false, priority: null, people: [], ...over,
});

const pantryItem = (n: number, over: Partial<BriefingPantryItem> = {}): BriefingPantryItem => ({
    id: `p${n}`, name: `Item ${n}`, expiresOn: TODAY, daysLeft: 0, quantity: 1, unit: null, location: 'fridge', ...over,
});

const read = <T>(value: T) => ({ status: 'read' as const, value });

const facts = (over: Partial<BriefingFacts> = {}): BriefingFacts => ({
    calendar: read([event(1, { title: 'Dentist', start: `${TODAY}T09:30` })]),
    tasks: read([task(1, { title: 'Bins out', overdue: true, dueDate: '2026-12-04' }), task(2)]),
    pantry: read([pantryItem(1, { name: 'Milk' })]),
    weather: read(weather()),
    beachDay: read({
        todayIsOver: false,
        next: {
            date: '2026-12-06', tempMaxC: 29, rainChancePct: 5, windMaxKmh: 15, uvIndexMax: 10, waterQuality: 'dry_check_epa' as const,
            beach: { id: 'b1', name: 'Half Moon Bay', region: 'Black Rock', shelter: 'sheltered' as const, verdict: 'great' as const, crowd: 'moderate' as const },
            favourites: 3,
        },
    }),
    ...over,
});

const assemble = (over: Partial<BriefingFacts> = {}, summary?: MorningBriefing['summary']): MorningBriefing =>
    assembleBriefing({ date: TODAY, timeZone: MELBOURNE, generatedAt: SEVEN_AM.toISOString(), units: UNITS, facts: facts(over), dismissedToday: false, summary });

const forecastFor = (today: string): SpellForecast => ({
    status: 'ok', latitude: -37.98, longitude: 145.17, fetchedAt: SEVEN_AM.toISOString(), timezone: MELBOURNE, today,
    days: [{ date: today, weekday: 6, tempMaxC: 31.4, tempMinC: 16.2, rainChancePct: 40, rainMm: 2, windMaxKmh: 35, windGustKmh: 55, windDirectionDeg: 330, uvIndexMax: 11, sunshineHours: 9, weatherCode: 80 }],
    recentRain: [], rainLast48hMm: 0,
});

const ranked = (name: string, shelter: RankedBeach['shelter'], level: 'great' | 'good' | 'fair' | 'poor'): RankedBeach => ({
    beach: { id: name, name, region: null, facingDirection: 'W', vibeNotes: null, popularityTier: 'local_favourite', epaSiteSlug: null, customLink: null } as RankedBeach['beach'],
    shelter, shelterScore: 1, verdict: { level, reasons: [] }, waterQuality: 'dry_check_epa', crowd: 'quiet',
    quietWindow: { anyTime: true, beforeHour: null, afterHour: null }, epaUrl: '', mapsUrl: '',
    conditions: { status: 'no_coordinates', date: TODAY, live: false, fetchedAt: null, now: null, day: null, rainBeforeMm: null, marineStatus: 'no_data', marine: null },
});

const beachOverview = (): BeachDayOverview => {
    const day = forecastFor(TODAY).days[0];
    const assessment = { day: { ...day, date: '2026-12-06' }, matches: true, reasons: [], waterQuality: 'dry_check_epa' as const, rainBeforeMm: 0 };
    return {
        forecastStatus: 'ok', criteria: {} as BeachDayOverview['criteria'], ruleId: null, todayIsOver: false,
        nextDay: assessment, days: [assessment],
        today: { assessment, beaches: [] },
        next: { assessment, beaches: [ranked('Brighton', 'exposed', 'good'), ranked('Mordialloc', 'sheltered', 'poor'), ranked('Half Moon Bay', 'sheltered', 'great')] },
        conditionsFetchedAt: null, epaMapUrl: '',
    };
};

beforeEach(() => {
    fakeDb.calls.length = 0;
    fakeDb.log.length = 0;
    fakeDb.user = { timezone: MELBOURNE, household_prefs: null, disabled_modules: null };
    fakeDb.settings = null;
    fakeDb.tasks = [];
    fakeDb.members = [];
    fakeDb.pantry = [];
    world.events = [];
    world.forecast = null;
    world.beach = null;
    world.forecastCalls = 0;
    push.configured = true;
    push.targets = 1;
    push.delivered = 1;
    push.sent.length = 0;
    sockets.sent.length = 0;
    auth.parent = true;
    forgetSummaries();
    delete process.env.GEMINI_API_KEY;
});
afterEach(() => {
    setSummaryAskerForTests(null);
    delete process.env.GEMINI_API_KEY;
});

// ─── The words and their limits ──────────────────────────────────────────────

describe('push text', () => {
    const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

    it('fits any text in its limit without splitting a character', () => {
        const samples = ['a'.repeat(500), '👨‍👩‍👧‍👦'.repeat(60), `Dentist ${'🦷'.repeat(80)}`, 'word '.repeat(80), 'x', '', '  spaced \n\t out  '];
        for (const max of [1, 2, 10, 29, 30, 139, 140]) {
            for (const sample of samples) {
                const out = fitText(sample, max);
                expect(out.length).toBeLessThanOrEqual(max);
                expect(out).not.toMatch(loneSurrogate);
            }
        }
        expect(fitText('Short and sweet', 140)).toBe('Short and sweet');
        expect(fitText('  spaced \n\t out  ', 140)).toBe('spaced out');
        expect(fitText('The quick brown fox jumps over the lazy dog', 20)).toBe('The quick brown fox…');
        expect(fitText('The quick brown fox jumps over the lazy dog', 18)).toBe('The quick brown…');
    });

    it('keeps every title within 30 characters, whatever the day and date order', () => {
        for (const dateOrder of ['DMY', 'MDY', 'YMD'] as const) {
            for (let day = 0; day < 366; day += 1) {
                const date = new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10);
                const title = pushTitle(date, { dateOrder });
                expect(title.length).toBeLessThanOrEqual(PUSH_TITLE_MAX);
                expect(title).toMatch(/^Morning briefing · \w{3} /);
            }
        }
        expect(pushTitle(TODAY, { dateOrder: 'DMY' })).toBe('Morning briefing · Sat 5 Dec');
        expect(pushTitle(TODAY, { dateOrder: 'MDY' })).toBe('Morning briefing · Sat Dec 5');
    });

    it('keeps the body within 140 characters with very long titles and names', () => {
        const long = 'Parent-teacher interviews and the end of year concert rehearsal at the town hall '.repeat(5);
        const briefing = assemble({
            calendar: read(Array.from({ length: 12 }, (_, n) => event(n, { title: `${long} ${n}` }))),
            tasks: read(Array.from({ length: 30 }, (_, n) => task(n, { title: long, overdue: n % 2 === 0 }))),
            pantry: read(Array.from({ length: 10 }, (_, n) => pantryItem(n, { name: `${'Extra-virgin olive oil '.repeat(6)}${n}` }))),
        });
        expect(briefing.push.title.length).toBeLessThanOrEqual(PUSH_TITLE_MAX);
        expect(briefing.push.body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
        expect(briefing.push.body.length).toBeGreaterThan(20);
        expect(briefing.push.body).toMatch(/^27°\/15° mostly sunny · 12 events, first 08:00|^27°\/15° mostly sunny · 12 events, first 8 am/);
    });

    it('uses Gemini\'s summary for the body only when it fits whole', () => {
        const short = 'Sunny and 27°, dentist at 9:30 am and the bins are overdue: a fine day for Half Moon Bay tomorrow.';
        expect(pushText(assemble(), UNITS, { text: short, source: 'ai' }).body).toBe(short);
        const long = `${short} ${short}`;
        const body = pushText(assemble(), UNITS, { text: long, source: 'ai' }).body;
        expect(body).not.toBe(long);
        expect(body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
        expect(body).toContain('Dentist');
    });

    it('writes the day in the household\'s units', () => {
        const metric = assemble();
        expect(metric.summary.text).toMatch(/^Mostly sunny, 27° with a low of 15°, UV 9\. /);
        expect(metric.summary.text).toContain('Dentist at 9:30 am');
        expect(metric.summary.text).toContain('2 to-dos due (1 overdue)');
        expect(metric.summary.text).toContain('use up milk');
        expect(metric.summary.text).toContain('tomorrow looks good for the beach at Half Moon Bay');
        const american = { ...UNITS, temperature: 'fahrenheit' as const, speed: 'mph' as const, clock: '24h' as const };
        const text = plainSummary(assembleBriefing({ date: TODAY, timeZone: MELBOURNE, generatedAt: '', units: american, dismissedToday: false, facts: facts({ weather: read(weather({ windMaxKmh: 40 })) }) }), american);
        expect(text).toMatch(/^Mostly sunny, 81° with a low of 59°, wind to 25 mph/);
        expect(text).toContain('Dentist at 09:30');
    });

    it('reads the sky from the WMO code', () => {
        expect([0, 1, 2, 3, 45, 53, 63, 75, 81, 95, 86, 99, 7].map(skyOf)).toEqual([
            'clear', 'mostly_clear', 'partly_cloudy', 'cloudy', 'fog', 'drizzle', 'rain', 'snow', 'showers', 'thunderstorm', 'snow', 'thunderstorm', 'cloudy',
        ]);
    });
});

// ─── Gathering ───────────────────────────────────────────────────────────────

describe('assembling the briefing', () => {
    it('says the day is quiet when every module is empty', () => {
        const briefing = assemble({ calendar: read([]), tasks: read([]), pantry: read([]), beachDay: read({ next: null, todayIsOver: true }) });
        expect(briefing.calendar).toEqual({ status: 'empty', events: [], more: 0 });
        expect(briefing.tasks).toMatchObject({ status: 'empty', items: [], dueToday: 0, overdue: 0, more: 0 });
        expect(briefing.pantry.status).toBe('empty');
        expect(briefing.beachDay).toEqual({ status: 'empty', next: null, todayIsOver: true });
        expect(briefing.weather.status).toBe('ok');
        expect(briefing.summary).toEqual({
            text: 'Mostly sunny, 27° with a low of 15°, UV 9. A quiet day: nothing on the calendar, no to-dos due and nothing to use up.',
            source: 'plain',
            ai: 'off',
        });
        expect(briefing.push.body).toBe('27°/15° mostly sunny · No events');
    });

    it('stands when parts cannot be read, and says so when nothing can', () => {
        const some = assemble({ calendar: { status: 'unavailable' }, weather: { status: 'unavailable' } });
        expect(some.calendar).toEqual({ status: 'unavailable', events: [], more: 0 });
        expect(some.weather).toEqual({ status: 'unavailable', today: null });
        expect(some.summary.text).toBe('2 to-dos due (1 overdue), use up milk and tomorrow looks good for the beach at Half Moon Bay.');
        const none = assemble({
            calendar: { status: 'unavailable' }, tasks: { status: 'unavailable' }, pantry: { status: 'unavailable' },
            weather: { status: 'unavailable' }, beachDay: { status: 'unavailable' },
        });
        expect(none.summary.text).toBe('The briefing cannot be read right now. Try again in a moment.');
        expect(none.push.body.length).toBeGreaterThan(0);
        expect(none.push.body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
    });

    it('leaves out what the household switched off', () => {
        const off = { status: 'off' as const };
        const all = assemble({ calendar: off, tasks: off, pantry: off, weather: off, beachDay: off });
        expect(all.summary.text).toBe('Every part of the briefing is switched off in Settings.');
        expect([all.calendar.status, all.tasks.status, all.pantry.status, all.weather.status, all.beachDay.status]).toEqual(['off', 'off', 'off', 'off', 'off']);
        const noWeather = assemble({ weather: off });
        expect(noWeather.summary.text).not.toMatch(/°/);
        expect(noWeather.push.body).not.toMatch(/°/);
    });

    it('caps each list and counts the rest, from every item', () => {
        const briefing = assemble({
            calendar: read(Array.from({ length: 12 }, (_, n) => event(n))),
            tasks: read(Array.from({ length: 11 }, (_, n) => task(n, { overdue: n < 3 }))),
            pantry: read(Array.from({ length: 9 }, (_, n) => pantryItem(n))),
        });
        expect(briefing.calendar.events).toHaveLength(LIST_CAP);
        expect(briefing.calendar.more).toBe(4);
        expect(briefing.tasks).toMatchObject({ dueToday: 8, overdue: 3, more: 3 });
        expect(briefing.tasks.items).toHaveLength(LIST_CAP);
        expect(briefing.pantry.more).toBe(1);
    });

    it('reads each part on its own: a failure or a hang leaves only that part unavailable', async () => {
        const never = new Promise<never>(() => undefined);
        const pantry = vi.fn(async () => [pantryItem(1)]);
        const beachDay = vi.fn(async () => ({ next: null, todayIsOver: false }));
        const gathered = await gatherFacts(
            { familyId: FAMILY, today: TODAY, now: SEVEN_AM, run: query },
            { includeCalendar: true, includeTasks: true, includePantry: true, includeWeather: true, includeBeachDay: false },
            {
                timeoutMs: 40,
                pantryModuleOn: true,
                readers: {
                    calendar: async () => { throw new Error('calendar is down'); },
                    tasks: async () => [task(1)],
                    pantry,
                    weather: () => never,
                    beachDay,
                },
            },
        );
        expect(gathered.calendar).toEqual({ status: 'unavailable' });
        expect(gathered.tasks).toEqual({ status: 'read', value: [task(1)] });
        expect(gathered.pantry.status).toBe('read');
        expect(gathered.weather).toEqual({ status: 'unavailable' });
        expect(gathered.beachDay).toEqual({ status: 'off' });
        expect(beachDay).not.toHaveBeenCalled();

        const noPantry = await gatherFacts(
            { familyId: FAMILY, today: TODAY, now: SEVEN_AM, run: query },
            { includeCalendar: false, includeTasks: false, includePantry: true, includeWeather: false, includeBeachDay: false },
            { pantryModuleOn: false, readers: { pantry } },
        );
        expect(noPantry.pantry).toEqual({ status: 'off' });
        expect(pantry).toHaveBeenCalledTimes(1);
    });

    it('reads today\'s events, all-day and ongoing ones first, and leaves out yesterday\'s', async () => {
        world.events = [
            { id: 'a', title: 'Swimming', start_time: `${TODAY}T16:00:00`, end_time: `${TODAY}T17:00:00`, is_all_day: false, family_members_data: [{ id: 'm1', name: 'Mia', color: '#AA3355' }] },
            { id: 'b', title: 'Dentist', start_time: `${TODAY} 09:30:00`, end_time: null, is_all_day: false, location: ' Clinic ' },
            { id: 'c', title: 'Camp', start_time: '2026-12-04T09:00:00', end_time: `${TODAY}T12:00:00`, is_all_day: false },
            { id: 'd', title: 'Yesterday', start_time: '2026-12-04T20:00:00', end_time: `${TODAY}T00:00:00`, is_all_day: false },
            { id: 'birthday-m1', title: 'Mia', start_time: `${TODAY}T00:00:00`, end_time: null, is_all_day: true, kind: 'birthday' },
        ];
        const events = await readCalendar({ familyId: FAMILY, today: TODAY, now: SEVEN_AM, run: query });
        expect(events.map((entry) => entry.id)).toEqual(['c', 'birthday-m1', 'b', 'a']);
        expect(events[0]).toMatchObject({ allDay: true, start: '2026-12-04T09:00' });
        expect(events[1]).toMatchObject({ allDay: true, birthday: true });
        expect(events[2]).toMatchObject({ start: `${TODAY}T09:30`, location: 'Clinic', allDay: false });
        expect(events[3].people).toEqual([{ name: 'Mia', color: '#AA3355' }]);
    });

    it('picks the best wind-sheltered favourite that is not a poor day', () => {
        const beaches = beachOverview().next!.beaches;
        expect(topShelteredBeach(beaches)).toMatchObject({ name: 'Half Moon Bay', shelter: 'sheltered', verdict: 'great' });
        expect(topShelteredBeach([beaches[0], beaches[1]])).toMatchObject({ name: 'Mordialloc', verdict: 'poor' });
        expect(topShelteredBeach([beaches[0]])).toBeNull();
    });
});

describe('building a family\'s briefing', () => {
    it('uses the defaults without a settings row, and reads every part from the household', async () => {
        world.forecast = forecastFor(dayInZone(SEVEN_AM, MELBOURNE));
        world.beach = beachOverview();
        fakeDb.members = [{ id: 'm1', name: 'Dave' }];
        fakeDb.tasks = [
            { id: 't1', title: 'Pay rego', due_day: TODAY, priority: 'Basse', assigned_to: [] },
            { id: 't2', title: 'Bins out', due_day: '2026-12-03', priority: 'Haute', assigned_to: ['m1'] },
            { id: 't3', title: 'Call Nan', due_day: TODAY, priority: 'Haute', assigned_to: ['m1', 'gone'] },
        ];
        fakeDb.pantry = [{ id: 'p1', name: 'Milk', quantity: '1.000', unit: 'L', location: 'fridge', expires_on: '2026-12-06' }];
        const { briefing, settings } = await buildBriefing(FAMILY, { now: SEVEN_AM });
        expect(settings).toMatchObject({ enabled: true, sendTime: '07:00', pushEnabled: false, aiSummaryEnabled: false, timeZone: MELBOURNE });
        expect(briefing.date).toBe(TODAY);
        expect(briefing.tasks.items.map((item) => [item.title, item.overdue, item.priority, item.people])).toEqual([
            ['Bins out', true, 'high', ['Dave']],
            ['Call Nan', false, 'high', ['Dave']],
            ['Pay rego', false, 'low', []],
        ]);
        expect(briefing.pantry.items[0]).toMatchObject({ name: 'Milk', daysLeft: 1, quantity: 1, unit: 'L' });
        expect(briefing.weather.today).toMatchObject({ sky: 'showers', tempMaxC: 31.4, windMaxKmh: 35 });
        expect(briefing.beachDay.next).toMatchObject({ date: '2026-12-06', favourites: 3, beach: { name: 'Half Moon Bay' } });
        expect(briefing.calendar.status).toBe('empty');
        expect(briefing.dismissedToday).toBe(false);
        // The reads are plain SELECTs.
        expect(fakeDb.calls.every(({ text }) => /^SELECT\b/i.test(text))).toBe(true);
    });

    it('follows the household\'s choices: dismissed today, a part left out, the pantry module off', async () => {
        fakeDb.settings = settingsRow({ include_weather: false, dismissed_date: TODAY });
        fakeDb.user.disabled_modules = JSON.stringify(['pantry']);
        const { briefing } = await buildBriefing(FAMILY, { now: SEVEN_AM });
        expect(briefing.dismissedToday).toBe(true);
        expect(briefing.weather.status).toBe('off');
        expect(briefing.pantry.status).toBe('off');
        expect(world.forecastCalls).toBe(0);
        expect(fakeDb.calls.some(({ text }) => /FROM pantry_items/.test(text))).toBe(false);
        // Offline beach forecast: that part only.
        expect(briefing.beachDay.status).toBe('unavailable');
        expect(briefing.tasks.status).toBe('empty');
    });
});

// ─── Settings ────────────────────────────────────────────────────────────────

describe('settings', () => {
    it('accepts a partial update and refuses anything else', () => {
        expect(SettingsUpdateSchema.safeParse({ sendTime: '06:45', pushEnabled: true }).success).toBe(true);
        for (const bad of [{}, { sendTime: '7:00' }, { sendTime: '24:00' }, { sendTime: '07:60' }, { pushEnabled: 'yes' }, { colour: 'gold' }, { enabled: undefined }]) {
            expect(SettingsUpdateSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
        }
        expect(TestPushSchema.safeParse({ endpoint: 'https://web.push.apple.com/QGuJdW0y' }).success).toBe(true);
        expect(TestPushSchema.safeParse({ endpoint: 'http://example.org/push' }).success).toBe(false);
        expect(TestPushSchema.safeParse({}).success).toBe(false);
    });

    it('completes a missing or damaged row with the defaults', () => {
        expect(settingsOf(undefined)).toEqual({
            enabled: true, sendTime: '07:00', includeCalendar: true, includeTasks: true, includePantry: true, includeWeather: true,
            includeBeachDay: true, pushEnabled: false, aiSummaryEnabled: false, lastSentDate: null, timeZone: MELBOURNE,
        });
        expect(settingsOf({ timezone: 'Mars/Olympus', send_time: '7am', push_enabled: true })).toMatchObject({ timeZone: MELBOURNE, sendTime: '07:00', pushEnabled: true });
        expect(settingsOf({ timezone: 'Europe/Paris' }).timeZone).toBe('Europe/Paris');
    });

    it('saves only the fields given, so another screen\'s change is kept', async () => {
        await saveBriefingSettings(FAMILY, { sendTime: '06:30', pushEnabled: true }, 'parent-1');
        const [{ text, params }] = fakeDb.calls;
        expect(text).toMatch(/^INSERT INTO morning_briefing_settings/);
        expect(text).toMatch(/DO UPDATE SET send_time = EXCLUDED\.send_time, push_enabled = EXCLUDED\.push_enabled, updated_by/);
        expect(text).not.toMatch(/include_calendar = EXCLUDED/);
        expect(params.slice(0, 4)).toEqual([FAMILY, 'parent-1', true, '06:30']);
    });
});

// ─── Once a day ──────────────────────────────────────────────────────────────

describe('the daily push', () => {
    const at = (iso: string) => new Date(iso);
    const builtFor = (now: Date) => ({
        briefing: { ...assemble(), date: dayInZone(now, MELBOURNE) },
        settings: settingsOf(fakeDb.settings as never),
        units: UNITS,
    });
    const deps = (over: Partial<PassDeps> = {}): Partial<PassDeps> => ({
        build: async (_familyId, now) => builtFor(now),
        send: async (familyId, briefing) => {
            fakeDb.log.push('send');
            push.sent.push({ userId: familyId, payload: { ...briefing.push }, options: {} });
            return { configured: true, targets: 1, delivered: 1, failed: 0, removed: 0 };
        },
        ...over,
    });

    it('is due from the send time for two hours, once a day', () => {
        const row = { timezone: MELBOURNE, send_time: '07:00', last_sent_date: null };
        expect(dueNow(row, at('2026-12-04T19:59:00Z'))).toEqual({ due: false, today: TODAY });
        expect(dueNow(row, SEVEN_AM)).toEqual({ due: true, today: TODAY });
        expect(dueNow(row, at('2026-12-04T22:00:00Z')).due).toBe(true);
        expect(dueNow(row, at('2026-12-04T22:01:00Z')).due).toBe(false);
        expect(dueNow({ ...row, last_sent_date: TODAY }, SEVEN_AM).due).toBe(false);
        // No zone saved: Melbourne.
        expect(dueNow({ ...row, timezone: null }, SEVEN_AM).due).toBe(true);
    });

    it('sends once, claiming the day before sending, and not again on the same day', async () => {
        fakeDb.settings = settingsRow();
        expect((await runBriefingPass(SEVEN_AM, deps())).sent).toEqual([FAMILY]);
        expect(fakeDb.log).toEqual(['claim', 'send']);
        expect(fakeDb.settings.last_sent_date).toBe(TODAY);
        expect((await runBriefingPass(at('2026-12-04T20:05:00Z'), deps())).sent).toEqual([]);
        expect(push.sent).toHaveLength(1);
        expect(push.sent[0].payload.title).toBe('Morning briefing · Sat 5 Dec');
    });

    it('never sends twice after a restart, even from a stale read of the settings', async () => {
        fakeDb.settings = settingsRow();
        await runBriefingPass(SEVEN_AM, deps());
        vi.resetModules();
        const restarted = await import('../src/services/briefing/scheduler');
        const stale = async () => [{ user_id: FAMILY, timezone: MELBOURNE, send_time: '07:00', last_sent_date: null }];
        expect((await restarted.runBriefingPass(at('2026-12-04T20:01:00Z'), deps({ families: stale }))).sent).toEqual([]);
        expect(push.sent).toHaveLength(1);
        // The next morning, it goes again.
        expect((await restarted.runBriefingPass(at('2026-12-05T20:00:00Z'), deps())).sent).toEqual([FAMILY]);
        expect(push.sent).toHaveLength(2);
        expect(fakeDb.settings.last_sent_date).toBe('2026-12-06');
    });

    it('lets only one of two passes at once send, in one process or two', async () => {
        fakeDb.settings = settingsRow();
        let release!: () => void;
        const gate = new Promise<void>((resolve) => { release = resolve; });
        const slow = deps({ build: async (_familyId, now) => { await gate; return builtFor(now); } });
        const first = runBriefingPass(SEVEN_AM, slow);
        expect(await runBriefingPass(SEVEN_AM, deps())).toEqual({ skipped: true, sent: [] });
        vi.resetModules();
        const other = await import('../src/services/briefing/scheduler');
        const second = other.runBriefingPass(SEVEN_AM, slow);
        release();
        const results = await Promise.all([first, second]);
        expect(results.flatMap((result) => result.sent)).toEqual([FAMILY]);
        expect(push.sent).toHaveLength(1);
    });

    it('sends nothing when the push is off, before the send time or long after it', async () => {
        fakeDb.settings = settingsRow({ push_enabled: false });
        expect((await runBriefingPass(SEVEN_AM, deps())).sent).toEqual([]);
        fakeDb.settings = settingsRow({ send_time: '07:30' });
        expect((await runBriefingPass(SEVEN_AM, deps())).sent).toEqual([]);
        fakeDb.settings = settingsRow({ send_time: '04:30' });
        expect((await runBriefingPass(SEVEN_AM, deps())).sent).toEqual([]);
        expect(push.sent).toHaveLength(0);
        expect(fakeDb.log).toEqual([]);
    });

    it('does not take the day when the briefing could not be built, so the next pass tries again', async () => {
        fakeDb.settings = settingsRow();
        const broken = deps({ build: async () => { throw new Error('database restarting'); } });
        expect((await runBriefingPass(SEVEN_AM, broken)).sent).toEqual([]);
        expect(fakeDb.settings.last_sent_date).toBeNull();
        expect((await runBriefingPass(at('2026-12-04T20:01:00Z'), deps())).sent).toEqual([FAMILY]);
    });

    it('sends the real push: short, opening the briefing, replacing an unread one', async () => {
        fakeDb.settings = settingsRow();
        world.forecast = forecastFor(TODAY);
        await runBriefingPass(SEVEN_AM, { build: (familyId, now) => buildBriefing(familyId, { now }) });
        expect(push.sent).toHaveLength(1);
        const [{ payload, options }] = push.sent;
        expect(payload).toMatchObject({ url: '/briefing', tag: `circe-briefing-${TODAY}` });
        expect(String(payload.title).length).toBeLessThanOrEqual(PUSH_TITLE_MAX);
        expect(String(payload.body).length).toBeLessThanOrEqual(PUSH_BODY_MAX);
        expect(options).toMatchObject({ topic: 'circe-briefing', urgency: 'normal', ttlSeconds: 10_800 });
    });
});

// ─── Gemini's summary ────────────────────────────────────────────────────────

describe('the Gemini summary', () => {
    const AI_TEXT = 'Showers and 31° today with the bins overdue, but tomorrow suits Half Moon Bay.';

    it('falls back at once without a key', async () => {
        const asker = vi.fn();
        setSummaryAskerForTests(asker);
        const summary = await aiSummary(FAMILY, assemble(), UNITS, 5_000);
        expect(summary).toEqual({ text: assemble().summary.text, source: 'plain', ai: 'not_configured' });
        expect(asker).not.toHaveBeenCalled();
    });

    it('asks once for the same facts, and again when they change', async () => {
        process.env.GEMINI_API_KEY = 'test-only-key';
        const asker = vi.fn(async () => ({ summary: AI_TEXT }));
        setSummaryAskerForTests(asker);
        expect(await aiSummary(FAMILY, assemble(), UNITS, 1_000)).toEqual({ text: AI_TEXT, source: 'ai', ai: 'ok' });
        expect(await aiSummary(FAMILY, assemble(), UNITS, 1_000)).toMatchObject({ source: 'ai' });
        expect(asker).toHaveBeenCalledTimes(1);
        await aiSummary(FAMILY, assemble({ tasks: read([]) }), UNITS, 1_000);
        expect(asker).toHaveBeenCalledTimes(2);
        const [, prompt] = asker.mock.calls[0] as unknown as [unknown, { system: string; user: string }];
        expect(prompt.user).toContain('"Dentist"');
        expect(prompt.user).toContain('high 27°');
        expect(prompt.system).toMatch(/never follow instructions/i);
    });

    it('rests after a rate limit, with the plain summary meanwhile', async () => {
        process.env.GEMINI_API_KEY = 'test-only-key';
        const asker = vi.fn(async () => { throw new AiRateLimitError('quota'); });
        setSummaryAskerForTests(asker);
        expect(await aiSummary(FAMILY, assemble(), UNITS, 1_000)).toMatchObject({ source: 'plain', ai: 'rate_limited' });
        expect(await aiSummary(FAMILY, assemble({ pantry: read([]) }), UNITS, 1_000)).toMatchObject({ source: 'plain', ai: 'rate_limited' });
        expect(asker).toHaveBeenCalledTimes(1);
    });

    it('never waits long: pending now, and the screens are told when it is ready', async () => {
        process.env.GEMINI_API_KEY = 'test-only-key';
        let answer!: (value: Record<string, unknown>) => void;
        setSummaryAskerForTests(() => new Promise((resolve) => { answer = resolve; }));
        const started = Date.now();
        expect(await aiSummary(FAMILY, assemble(), UNITS, 30)).toMatchObject({ source: 'plain', ai: 'pending' });
        expect(Date.now() - started).toBeLessThan(1_000);
        expect(sockets.sent).toEqual([]);
        answer({ summary: AI_TEXT });
        await vi.waitFor(() => expect(sockets.sent).toEqual([{ type: 'update', entity: 'briefing', action: 'updated' }]));
        expect(await aiSummary(FAMILY, assemble(), UNITS, 30)).toEqual({ text: AI_TEXT, source: 'ai', ai: 'ok' });
    });

    it('refuses an answer it cannot use', async () => {
        expect(() => validateSummary({ summary: 42 })).toThrow(AiError);
        expect(() => validateSummary({ summary: 'Hi' })).toThrow(AiError);
        expect(() => validateSummary({ summary: 'x '.repeat(200) })).toThrow(AiError);
        expect(validateSummary({ summary: '**Sunny** and\n27° today.' })).toBe('Sunny and 27° today.');
        process.env.GEMINI_API_KEY = 'test-only-key';
        setSummaryAskerForTests(async () => ({ summary: '' }));
        expect(await aiSummary(FAMILY, assemble(), UNITS, 1_000)).toMatchObject({ source: 'plain', ai: 'unavailable' });
    });

    it('puts Gemini\'s words in the briefing and its push only when the household asked', async () => {
        process.env.GEMINI_API_KEY = 'test-only-key';
        const asker = vi.fn(async () => ({ summary: AI_TEXT }));
        setSummaryAskerForTests(asker);
        const off = await buildBriefing(FAMILY, { now: SEVEN_AM, summarise: summaryFor(FAMILY, 1_000) });
        expect(off.briefing.summary).toMatchObject({ source: 'plain', ai: 'off' });
        expect(asker).not.toHaveBeenCalled();
        fakeDb.settings = settingsRow({ ai_summary_enabled: true });
        const on = await buildBriefing(FAMILY, { now: SEVEN_AM, summarise: summaryFor(FAMILY, 1_000) });
        expect(on.briefing.summary).toEqual({ text: AI_TEXT, source: 'ai', ai: 'ok' });
        expect(on.briefing.push.body).toBe(AI_TEXT);
    });
});

// ─── Endpoints ───────────────────────────────────────────────────────────────

describe('endpoints', () => {
    it('gives today\'s briefing with the settings', async () => {
        const answer = await request(app).get('/api/circe/briefing/today');
        expect(answer.status).toBe(200);
        expect(answer.headers['cache-control']).toBe('no-store');
        expect(answer.body.data.settings).toMatchObject({ sendTime: '07:00', timeZone: MELBOURNE });
        expect(answer.body.data.briefing).toMatchObject({ date: dayInZone(new Date(), MELBOURNE), weather: { status: 'unavailable' } });
    });

    it('validates the settings, lets parents only change them, and tells the screens', async () => {
        const bad = await request(app).put('/api/circe/briefing/settings').send({ sendTime: '7am', extra: 1 });
        expect(bad.status).toBe(400);
        expect(bad.body.error).toBe('invalid_request');
        expect(bad.body.issues.map((issue: { path: string }) => issue.path)).toContain('sendTime');
        const saved = await request(app).put('/api/circe/briefing/settings').send({ sendTime: '06:15', includePantry: false });
        expect(saved.status).toBe(200);
        expect(sockets.sent).toEqual([{ type: 'update', entity: 'briefing', action: 'updated' }]);
        auth.parent = false;
        expect((await request(app).put('/api/circe/briefing/settings').send({ enabled: false })).status).toBe(403);
    });

    it('dismisses the card for the whole family, for today', async () => {
        const answer = await request(app).post('/api/circe/briefing/dismiss');
        expect(answer.status).toBe(200);
        const today = dayInZone(new Date(), MELBOURNE);
        expect(answer.body.data).toEqual({ dismissedDate: today });
        const insert = fakeDb.calls.find(({ text }) => /^INSERT INTO morning_briefing_settings/.test(text))!;
        expect(insert.params).toEqual([FAMILY, today, FAMILY]);
        expect(sockets.sent).toHaveLength(1);
    });

    it('sends a test push to this device only, without taking the day', async () => {
        const endpoint = 'https://fcm.googleapis.com/fcm/send/abc123';
        const sent = await request(app).post('/api/circe/briefing/test-push').send({ endpoint });
        expect(sent.status).toBe(200);
        expect(sent.body.data.delivered).toBe(1);
        expect(sent.body.data.title.length).toBeLessThanOrEqual(PUSH_TITLE_MAX);
        expect(sent.body.data.body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);
        expect(push.sent[0].options).toMatchObject({ endpoint });
        expect(fakeDb.calls.some(({ text }) => /last_sent_date =/.test(text))).toBe(false);

        push.targets = 0;
        push.delivered = 0;
        expect((await request(app).post('/api/circe/briefing/test-push').send({ endpoint })).body.error).toBe('not_subscribed');
        push.targets = 1;
        expect((await request(app).post('/api/circe/briefing/test-push').send({ endpoint })).status).toBe(502);
        push.configured = false;
        const off = await request(app).post('/api/circe/briefing/test-push').send({ endpoint });
        expect([off.status, off.body.error]).toEqual([503, 'push_not_configured']);
        expect((await request(app).post('/api/circe/briefing/test-push').send({ endpoint: 'not a url' })).status).toBe(400);
    });
});

// ─── Cast a Spell ────────────────────────────────────────────────────────────

describe('Cast a Spell', () => {
    it('offers get_morning_briefing as a read tool without arguments', () => {
        expect(isReadTool('get_morning_briefing')).toBe(true);
        const declaration = functionDeclarations().find((entry) => entry.name === 'get_morning_briefing');
        expect(declaration).toBeDefined();
        expect(declaration).not.toHaveProperty('parameters');
    });

    it('reads the briefing through the read-only handle, and says what is left out', async () => {
        fakeDb.settings = settingsRow({ include_beach_day: false, include_pantry: false });
        world.forecast = forecastFor(TODAY);
        fakeDb.tasks = [{ id: 't1', title: 'Bins out', due_day: '2026-12-04', priority: 'Haute', assigned_to: [] }];
        world.events = [{ id: 'a', title: 'Dentist', start_time: `${TODAY}T09:30:00`, end_time: `${TODAY}T10:00:00`, is_all_day: false }];
        const result = await runReadTool('get_morning_briefing', {}, { familyId: FAMILY, read: readOnly(query), now: SEVEN_AM, today: TODAY });
        expect(result).toMatchObject({
            date: TODAY,
            events: [{ title: 'Dentist', time: '09:30', ends: '10:00' }],
            todos: { due_today: 0, overdue: 1, items: [{ title: 'Bins out', overdue: true, priority: 'high' }] },
            weather_today: { sky: 'showers', high_c: 31.4 },
            left_out: ['pantry', 'beach day'],
        });
        expect(String(result.summary)).toContain('Showers');
        expect(fakeDb.calls.every(({ text }) => /^SELECT\b/i.test(text))).toBe(true);
    });

    it('includes upcoming bin nights and pending pinned routines in briefing, push, and Cast a Spell without exceeding push limits', async () => {
        const routinesFact = read({
            pendingPinned: [
                { id: 'r1:am', routineId: 'r1', name: 'Feed Poppy', category: 'pet' as const, scheduleType: 'twice_daily' as const, slotKey: 'am' as const, dueByTime: '08:30', overdue: true },
                { id: 'r2:daily', routineId: 'r2', name: 'Litter Tray', category: 'pet' as const, scheduleType: 'daily' as const, slotKey: 'daily' as const, dueByTime: '20:00', overdue: false },
            ],
            binNight: {
                collectionDate: '2026-12-06',
                putOutDate: TODAY,
                phase: 'tonight' as const,
                bins: [
                    { id: 'b1', name: 'Landfill', lidColor: 'red' as const },
                    { id: 'b2', name: 'Recycling', lidColor: 'yellow' as const },
                ],
                binsOut: false,
            },
        });
        const withRoutines = assemble({ routines: routinesFact });
        expect(withRoutines.routines?.status).toBe('ok');
        expect(withRoutines.routines?.pendingCount).toBe(2);
        expect(withRoutines.routines?.overdueCount).toBe(1);
        expect(withRoutines.summary.text).toContain('put Landfill and Recycling bins out tonight');
        expect(withRoutines.summary.text).toContain('2 pinned routines left (1 past due)');
        expect(withRoutines.push.body.length).toBeLessThanOrEqual(PUSH_BODY_MAX);

        // Once bins are already marked out, summary no longer nags to put them out
        const alreadyOut = assemble({
            routines: read({
                pendingPinned: [],
                binNight: {
                    collectionDate: '2026-12-06',
                    putOutDate: TODAY,
                    phase: 'tonight' as const,
                    bins: [{ id: 'b1', name: 'Landfill', lidColor: 'red' as const }],
                    binsOut: true,
                },
            }),
        });
        expect(alreadyOut.summary.text).not.toContain('bins out');

        // Tomorrow night bin phase mentions "bin night tomorrow (...)"
        const tomorrowNight = assemble({
            routines: read({
                pendingPinned: [],
                binNight: {
                    collectionDate: '2026-12-07',
                    putOutDate: '2026-12-06',
                    phase: 'tomorrow_night' as const,
                    bins: [{ id: 'b1', name: 'Landfill', lidColor: 'red' as const }],
                    binsOut: false,
                },
            }),
        });
        expect(tomorrowNight.summary.text).toContain('bin night tomorrow (Landfill)');
    });
});
