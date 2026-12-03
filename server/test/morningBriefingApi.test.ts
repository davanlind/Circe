import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, query, registerWithPassword, resetState, startSuite, stopSuite } from './helpers';
import { forgetFamilyTimeZones } from '../src/lib/timeZone';
import { setForecastFetcherForTests } from '../src/lib/weather';
import { forgetSummaries } from '../src/services/briefing/aiSummary';
import { claimDailySend } from '../src/services/briefing/settings';

// Circe Morning Briefing against PostgreSQL (CI): the migration, the settings
// upsert, Dismiss for today and the once-a-day claim with the real SQL. The
// forecast is stubbed; Gemini and the push service are never reached.

beforeAll(startSuite);
afterAll(stopSuite);

let parent: { token: string; user: { id: string } };
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeEach(async () => {
    await resetState();
    forgetFamilyTimeZones();
    forgetSummaries();
    parent = await registerWithPassword('parent@example.org');
    await query("UPDATE users SET timezone = 'Australia/Melbourne' WHERE id = $1", [parent.user.id]);
    setForecastFetcherForTests(async () => new Response('offline', { status: 503 }));
    delete process.env.GEMINI_API_KEY;
});
afterEach(() => setForecastFetcherForTests(null));

describe('settings', () => {
    it('starts from the defaults and saves only the fields given', async () => {
        const first = await request(app).get('/api/circe/briefing/settings').set(bearer(parent.token));
        expect(first.body.data).toMatchObject({ enabled: true, sendTime: '07:00', pushEnabled: false, timeZone: 'Australia/Melbourne', lastSentDate: null });

        const saved = await request(app).put('/api/circe/briefing/settings').set(bearer(parent.token)).send({ sendTime: '06:30', includeTasks: false });
        expect(saved.status).toBe(200);
        expect(saved.body.data).toMatchObject({ sendTime: '06:30', includeTasks: false, includeCalendar: true });
        await request(app).put('/api/circe/briefing/settings').set(bearer(parent.token)).send({ pushEnabled: true });
        const row = (await query('SELECT send_time, include_tasks, push_enabled, updated_by FROM morning_briefing_settings WHERE user_id = $1', [parent.user.id])).rows[0];
        expect(row).toMatchObject({ send_time: '06:30', include_tasks: false, push_enabled: true, updated_by: parent.user.id });

        const bad = await request(app).put('/api/circe/briefing/settings').set(bearer(parent.token)).send({ sendTime: '25:00' });
        expect(bad.status).toBe(400);
    });
});

describe('today', () => {
    it('reads the household, dismisses for the day and brings it back', async () => {
        const today = (await request(app).get('/api/circe/briefing/today').set(bearer(parent.token))).body.data.briefing.date as string;
        await query(
            `INSERT INTO tasks (user_id, title, due_date, priority, is_completed) VALUES ($1, 'Bins out', $2::date - 1, 'Haute', false), ($1, 'Done already', $2::date, 'Basse', true)`,
            [parent.user.id, today],
        );
        await query(`INSERT INTO pantry_items (user_id, name, quantity, location, expires_on) VALUES ($1, 'Milk', 1, 'fridge', $2::date + 1), ($1, 'Rice', 1, 'cupboard', $2::date + 30)`, [parent.user.id, today]);

        const briefing = (await request(app).get('/api/circe/briefing/today').set(bearer(parent.token))).body.data.briefing;
        expect(briefing.tasks).toMatchObject({ status: 'ok', overdue: 1, dueToday: 0, items: [{ title: 'Bins out', overdue: true, priority: 'high' }] });
        expect(briefing.pantry.items.map((item: { name: string; daysLeft: number }) => [item.name, item.daysLeft])).toEqual([['Milk', 1]]);
        expect(briefing.calendar.status).toBe('empty');
        expect(briefing.weather.status).toBe('unavailable');
        expect(briefing.push.title.length).toBeLessThanOrEqual(30);
        expect(briefing.push.body.length).toBeLessThanOrEqual(140);

        await request(app).post('/api/circe/briefing/dismiss').set(bearer(parent.token)).expect(200);
        expect((await request(app).get('/api/circe/briefing/today').set(bearer(parent.token))).body.data.briefing.dismissedToday).toBe(true);
        await request(app).post('/api/circe/briefing/undismiss').set(bearer(parent.token)).expect(200);
        expect((await request(app).get('/api/circe/briefing/today').set(bearer(parent.token))).body.data.briefing.dismissedToday).toBe(false);
    });
});

describe('the daily claim', () => {
    it('is won once per day, only while the push is on', async () => {
        const family = parent.user.id;
        expect(await claimDailySend(family, '2026-12-05')).toBe(false); // no row: push off
        await request(app).put('/api/circe/briefing/settings').set(bearer(parent.token)).send({ pushEnabled: true });
        const [a, b] = await Promise.all([claimDailySend(family, '2026-12-05'), claimDailySend(family, '2026-12-05')]);
        expect([a, b].filter(Boolean)).toHaveLength(1);
        expect(await claimDailySend(family, '2026-12-05')).toBe(false);
        expect(await claimDailySend(family, '2026-12-04')).toBe(false);
        expect(await claimDailySend(family, '2026-12-06')).toBe(true);
        await request(app).put('/api/circe/briefing/settings').set(bearer(parent.token)).send({ enabled: false });
        expect(await claimDailySend(family, '2026-12-07')).toBe(false);
    });
});
