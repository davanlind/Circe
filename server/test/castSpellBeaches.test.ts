import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Cast a Spell at the beach, without a database or the network: live conditions
// and suggestions are read without asking, and a beach is saved or removed only
// by the person's tap on its card.

const FAMILY = '11111111-1111-4111-8111-111111111111';
const HALF_MOON = '22222222-2222-4222-8222-222222222222';
const GONE = '33333333-3333-4333-8333-333333333333';

const fakeDb = vi.hoisted(() => ({
    calls: [] as Array<{ text: string; params: unknown[] }>,
    beaches: [] as Array<Record<string, unknown>>,
}));

vi.mock('pg', () => {
    const answer = async (text: string, params: unknown[] = []) => {
        fakeDb.calls.push({ text: text.trim(), params });
        if (/^\s*INSERT/i.test(text)) return { rows: [{ id: 'new-beach' }], rowCount: 1 };
        const rows = /DELETE FROM favourite_beaches/.test(text) ? fakeDb.beaches.filter((row) => row.id === params[0])
            : /FROM favourite_beaches/.test(text) ? fakeDb.beaches
                : /FROM users/.test(text) ? [{ name: 'Dave', timezone: 'Australia/Melbourne', household_prefs: null }]
                    : [];
        return { rows, rowCount: rows.length };
    };
    class Pool {
        on() { return this; }
        async query(text: string, params?: unknown[]) { return answer(text, params); }
        async connect() { return { query: answer, release: () => undefined }; }
        async end() { /* nothing to close */ }
    }
    return { Pool, types: { setTypeParser: () => undefined }, default: { Pool } };
});

const google = vi.hoisted(() => ({ bodies: [] as any[], replies: [] as Array<() => Response> }));
vi.mock('../src/lib/safeFetch', async (original) => ({
    ...(await original<typeof import('../src/lib/safeFetch')>()),
    safeFetch: async (_url: string, init: { body: string }) => {
        google.bodies.push(JSON.parse(init.body));
        const next = google.replies.shift();
        if (!next) throw new Error('Google was asked once more than expected');
        return next();
    },
}));

const sockets = vi.hoisted(() => ({ sent: [] as Array<{ entity: string; action: string }> }));
vi.mock('../src/lib/broadcaster', async (original) => ({
    ...(await original<typeof import('../src/lib/broadcaster')>()),
    broadcast: (_familyId: string, message: { entity: string; action: string }) => { sockets.sent.push(message); },
}));

vi.mock('../src/middleware/auth', async (original) => ({
    ...(await original<typeof import('../src/middleware/auth')>()),
    authMiddleware: (req: any, _res: any, next: () => void) => {
        req.userId = '11111111-1111-4111-8111-111111111111';
        req.actualUserId = req.userId;
        return next();
    },
    isParentAccount: async () => true,
}));

import { BEACH_CONDITIONS_TIMEOUT_MS, forgetBeachConditions } from '../src/lib/beachConditions';
import { setLookupFetcherForTests } from '../src/lib/beachLookup';
import { addDays, dayInZone } from '../src/lib/timeZone';
import { setForecastFetcherForTests } from '../src/lib/weather';
import castSpellRoutes from '../src/routes/castSpell';
import { BEACH_TIMEOUT_MS, setBeachAskerForTests } from '../src/services/ai/beaches';
import { ExecuteRequestSchema, TOOLS } from '../src/services/castSpell/schemas';

const app = express().use(express.json()).use('/api/circe/spells', castSpellRoutes);
const says = (...parts: Array<Record<string, unknown>>) => () =>
    new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] }), { status: 200 });
const calls = (name: string, args: Record<string, unknown> = {}) => ({ functionCall: { name, args } });
const chat = (text: string) => request(app).post('/api/circe/spells/chat').send({ messages: [{ role: 'user', text }] });
const execute = (action: unknown, proposalId: string = crypto.randomUUID()) =>
    request(app).post('/api/circe/spells/execute').send({ proposalId, action });
const toolAnswer = (n = 0) => google.bodies.at(-1).contents.at(-1).parts[n].functionResponse.response;
const writes = () => fakeDb.calls.filter(({ text }) => !/^SELECT\b/i.test(text));

/** One tool call, and what it answered. */
const use = async (name: string, args: Record<string, unknown> = {}) => {
    google.replies.push(says(calls(name, args)), says({ text: 'Here.' }));
    const response = await chat('At the beach');
    expect(response.status).toBe(200);
    return { answer: toolAnswer(), data: response.body.data };
};

const row = (id: string, name: string, facing: string, latitude: number | null, longitude: number | null) => ({
    id, name, region: 'Bayside', facing_direction: facing, vibe_notes: 'quiet', popularity_tier: 'local_favourite', epa_site_slug: null,
    custom_link: null, latitude, longitude, created_at: '2026-12-01T00:00:00Z', created_by_name: 'Maya',
});

const TODAY = dayInZone(new Date(), 'Australia/Melbourne');
const DAYS = Array.from({ length: 9 }, (_, index) => addDays(TODAY, index - 2));
/** A fine day everywhere, 24 km/h from the east. */
const weather = {
    timezone: 'Australia/Melbourne',
    current: { time: `${TODAY}T10:00`, temperature_2m: 25, wind_speed_10m: 24, wind_gusts_10m: 30, wind_direction_10m: 90, uv_index: 8, weather_code: 1 },
    daily: {
        time: DAYS, weather_code: DAYS.map(() => 1), temperature_2m_max: DAYS.map(() => 28), temperature_2m_min: DAYS.map(() => 15),
        precipitation_sum: DAYS.map(() => 0), precipitation_probability_max: DAYS.map(() => 0), wind_speed_10m_max: DAYS.map(() => 24),
        wind_gusts_10m_max: DAYS.map(() => 30), wind_direction_10m_dominant: DAYS.map(() => 90), uv_index_max: DAYS.map(() => 9), sunshine_duration: DAYS.map(() => 40000),
    },
};
const marine = { current: { wave_height: 0.4, sea_surface_temperature: 19.5 }, daily: { time: DAYS, wave_height_max: DAYS.map(() => 0.6) } };

const openMeteo: string[] = [];
const serverEnv = { ...process.env };
beforeEach(() => {
    process.env = { ...serverEnv, GEMINI_API_KEY: 'test-key-not-real' };
    fakeDb.calls.length = 0;
    fakeDb.beaches = [row(HALF_MOON, 'Half Moon Bay', 'W', -37.9688, 145.0108), row('44444444-4444-4444-8444-444444444444', 'Lorne Beach', 'E', -38.5381, 143.9772)];
    google.bodies.length = 0;
    google.replies.length = 0;
    sockets.sent.length = 0;
    openMeteo.length = 0;
    forgetBeachConditions();
    setForecastFetcherForTests(async (url) => {
        openMeteo.push(url);
        const body = url.includes('marine') ? marine : weather;
        const count = new URL(url).searchParams.get('latitude')?.split(',').length ?? 0;
        return new Response(JSON.stringify(count > 1 ? Array(count).fill(body) : body), { status: 200 });
    });
    setLookupFetcherForTests(async () => new Response(JSON.stringify([{
        lat: '-38.1961364', lon: '145.0662460', type: 'beach', name: 'Sunnyside North Beach',
        display_name: 'Sunnyside North Beach, Mount Eliza, Victoria, Australia', address: { suburb: 'Mount Eliza' },
    }]), { status: 200 }));
    setBeachAskerForTests(async () => ({ suggestions: [
        { name: 'Half Moon Bay', region: 'Black Rock', latitude: -37.97, longitude: 145.01, facing_direction: 'W', popularity_tier: 'local_favourite', vibe_notes: 'x', why_it_fits: 'x' },
        { name: 'Mills Beach', region: 'Mornington', latitude: -38.21, longitude: 145.05, facing_direction: 'NW', popularity_tier: 'local_favourite', vibe_notes: 'calm', why_it_fits: 'Shallow and calm.' },
        { name: 'Fossil Beach', region: 'Mornington', latitude: -38.24, longitude: 145.02, facing_direction: 'W', popularity_tier: 'hidden_gem', vibe_notes: 'quiet', why_it_fits: 'Hardly anyone goes.' },
        { name: 'Balnarring Beach', region: 'Balnarring', latitude: -38.39, longitude: 145.12, facing_direction: 'SE', popularity_tier: 'hidden_gem', vibe_notes: 'quiet', why_it_fits: 'Long and quiet.' },
    ] }));
});
afterEach(() => {
    process.env = { ...serverEnv };
    setForecastFetcherForTests(null);
    setLookupFetcherForTests(null);
    setBeachAskerForTests(null);
});

describe('reading about beaches', () => {
    it('gives every favourite with its live conditions, the sheltered one first, in one batch', async () => {
        const { answer, data } = await use('get_spells_and_beach_day');
        expect(data.toolsUsed).toEqual(['get_spells_and_beach_day']);
        expect(answer.favourite_beaches_now.map((beach: any) => [beach.name, beach.wind_shelter])).toEqual([['Half Moon Bay', 'sheltered'], ['Lorne Beach', 'exposed']]);
        expect(answer.favourite_beaches_now[0]).toMatchObject({
            id: HALF_MOON, faces: 'W', verdict: 'great', now: { temp_c: 25, wind_kmh: 24, wind_from: 'E' }, max_temp_c: 28, max_uv: 9, wave_height_m: 0.4, water_temp_c: 19.5,
        });
        // Home, then the two beaches together: their weather, and their sea.
        expect(openMeteo.map((url) => new URL(url).searchParams.get('latitude')!.split(',').length).sort()).toEqual([1, 2, 2]);
        expect(writes()).toEqual([]);
    });

    it('suggests beaches they do not have, checked for the day they asked for', async () => {
        const date = addDays(TODAY, 2);
        const { answer, data } = await use('suggest_beaches', { vibe: 'quiet', date });
        expect(data.toolsUsed).toEqual(['suggest_beaches']);
        expect(data.proposals).toEqual([]);
        expect(answer.for_date).toBe(date);
        expect(answer.suggestions.map((beach: any) => beach.name).sort()).toEqual(['Balnarring Beach', 'Fossil Beach', 'Mills Beach']);
        expect(answer.suggestions[0]).toMatchObject({ wind_shelter: 'sheltered', max_temp_c: 28, wave_height_m: 0.6, why_it_fits: 'Hardly anyone goes.', latitude: -38.24 });
        expect(answer.saved_favourites_that_day[0].name).toBe('Half Moon Bay');
        expect(writes()).toEqual([]);
    });

    it('says when the day is out of the forecast\'s reach, and where ideas come from without Gemini\'s', async () => {
        setBeachAskerForTests(async () => {
            const { AiError } = await import('../src/services/ai');
            throw new AiError('AI_PROVIDER_ERROR', 'Quota exceeded', { httpStatus: 429, status: 'RESOURCE_EXHAUSTED', reason: '', model: 'x' });
        });
        const { answer } = await use('suggest_beaches', { date: addDays(TODAY, 30) });
        expect(answer.date_note).toMatch(/further than the 7-day forecast/);
        expect(answer.source_note).toMatch(/at its limit/);
        expect(answer.suggestions).toHaveLength(4);
    });
});

describe('suggest_beaches never stalls a turn', () => {
    it('asks GEMINI_BEACH_MODEL with its own 20 s limit', async () => {
        const asked: Array<{ model: string; timeoutMs: number }> = [];
        const usual = vi.fn(async (settings: { model: string }, prompt: { timeoutMs: number }) => {
            asked.push({ model: settings.model, timeoutMs: prompt.timeoutMs });
            return { suggestions: [{ name: 'Mills Beach', region: 'Mornington', latitude: -38.21, longitude: 145.05, facing_direction: 'NW', popularity_tier: 'local_favourite', vibe_notes: 'calm', why_it_fits: 'Calm.' }] };
        });
        setBeachAskerForTests(usual as never);
        await use('suggest_beaches', {});
        process.env.GEMINI_BEACH_MODEL = 'gemini-beach-test';
        await use('suggest_beaches', { vibe: 'calm' });
        expect(asked).toEqual([{ model: 'gemini-3.5-flash-lite', timeoutMs: 20_000 }, { model: 'gemini-beach-test', timeoutMs: 20_000 }]);
        expect(BEACH_TIMEOUT_MS).toBe(20_000);
    });

    it('asks Open-Meteo side by side: the forecast at home with the favourites, the weather with the sea', async () => {
        const spans = new Map<string, { start: number; end: number }>();
        let clock = 0;
        let inFlight = 0;
        let most = 0;
        setForecastFetcherForTests(async (url) => {
            inFlight += 1;
            most = Math.max(most, inFlight);
            const span = { start: (clock += 1), end: 0 };
            spans.set(url, span);
            // Every request waits for the others asked in the same breath.
            await new Promise((resolve) => setTimeout(resolve, 25));
            span.end = (clock += 1);
            inFlight -= 1;
            const body = url.includes('marine') ? marine : weather;
            const count = new URL(url).searchParams.get('latitude')?.split(',').length ?? 0;
            return new Response(JSON.stringify(count > 1 ? Array(count).fill(body) : body), { status: 200 });
        });
        const { answer } = await use('suggest_beaches', { vibe: 'quiet' });
        expect(answer.suggestions[0].max_temp_c).toBe(28);

        const find = (test: (url: string) => boolean) => [...spans.entries()].find(([url]) => test(url))![1];
        const overlap = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;
        const isSuggestion = (url: string) => url.includes('-38.2400');
        const home = find((url) => !url.includes('marine') && !url.includes('current='));
        const favouritesSea = find((url) => url.includes('marine') && !isSuggestion(url));
        const suggestionsWeather = find((url) => !url.includes('marine') && url.includes('current=') && isSuggestion(url));
        const suggestionsSea = find((url) => url.includes('marine') && isSuggestion(url));
        expect(spans.size).toBe(5);
        expect(overlap(home, favouritesSea)).toBe(true);
        expect(overlap(suggestionsWeather, suggestionsSea)).toBe(true);
        expect(most).toBe(3);
    });

    it('gives the weather alone when the sea lookup hangs past its own limit', async () => {
        const limits: number[] = [];
        const clocks: AbortController[] = [];
        const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
            limits.push(ms);
            const clock = new AbortController();
            clocks.push(clock);
            return clock.signal;
        });
        setForecastFetcherForTests(async (url, init) => {
            if (url.includes('marine')) {
                // Never answers: only its own limit ends it.
                return new Promise<Response>((_, reject) => init.signal!.addEventListener('abort', () => reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' }))));
            }
            const count = new URL(url).searchParams.get('latitude')?.split(',').length ?? 0;
            return new Response(JSON.stringify(count > 1 ? Array(count).fill(weather) : weather), { status: 200 });
        });
        // Each sea request's own limit runs out as soon as it is asked.
        const ringer = setInterval(() => clocks.forEach((clock, index) => {
            if (limits[index] === BEACH_CONDITIONS_TIMEOUT_MS) clock.abort();
        }), 5);
        try {
            const { answer } = await use('suggest_beaches', {});
            expect(answer.suggestions[0]).toMatchObject({ max_temp_c: 28 });
            expect(answer.suggestions[0].wave_height_m).toBeUndefined();
            expect(limits.filter((ms) => ms === BEACH_CONDITIONS_TIMEOUT_MS).length).toBe(4);
            expect(BEACH_CONDITIONS_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
        } finally {
            clearInterval(ringer);
            timeout.mockRestore();
        }
    });
});

describe('a beach card', () => {
    it('finds the place by itself, and saves nothing', async () => {
        const { data } = await use('propose_save_favourite_beach', { name: 'Sunnyside North', facing_direction: 'W' });
        expect(data.proposals).toEqual([{
            id: expect.any(String),
            kind: 'save_favourite_beach',
            beach: {
                name: 'Sunnyside North Beach', region: 'Mount Eliza', latitude: -38.19614, longitude: 145.06625, facingDirection: 'W',
                popularityTier: 'local_favourite', vibeNotes: null, location: 'exact',
            },
        }]);
        expect(writes()).toEqual([]);
        expect(sockets.sent).toEqual([]);
    });

    it('leaves the way it faces to the person when nobody knows, and says when the map does not know the place', async () => {
        const unknown = await use('propose_save_favourite_beach', { name: 'Sunnyside North Beach' });
        expect(unknown.data.proposals[0].beach.facingDirection).toBeNull();
        expect(unknown.answer.note).toMatch(/picks it on the card/);

        setLookupFetcherForTests(async () => { throw new Error('offline'); });
        setForecastFetcherForTests(async () => { throw new Error('offline'); });
        const lost = await use('propose_save_favourite_beach', { name: 'Fossil Beach', facing_direction: 'W' });
        expect(lost.data.proposals[0].beach).toMatchObject({ location: 'missing', latitude: null, longitude: null });
        const suggested = await use('propose_save_favourite_beach', { name: 'Fossil Beach', facing_direction: 'W', latitude: '-38.24', longitude: 145.02 });
        expect(suggested.data.proposals[0].beach).toMatchObject({ location: 'approximate', latitude: -38.24, longitude: 145.02 });
    });

    it('is not made for a beach they already have, or do not have', async () => {
        const double = await use('propose_save_favourite_beach', { name: 'half moon bay beach' });
        expect([double.data.proposals, double.answer.error]).toEqual([[], 'already_a_favourite']);
        const stranger = await use('propose_remove_favourite_beach', { name: 'Bells Beach' });
        expect([stranger.data.proposals, stranger.answer.error]).toEqual([[], 'not_a_favourite']);
        expect(stranger.answer.favourites).toHaveLength(2);
        expect((await use('propose_remove_favourite_beach', { beach_id: GONE })).answer.error).toBe('no_favourite_beach_with_this_id');
    });

    it('to remove one names it, and removes nothing', async () => {
        const { data } = await use('propose_remove_favourite_beach', { name: 'Half Moon' });
        expect(data.proposals[0]).toMatchObject({ kind: 'remove_favourite_beach', removal: { beachId: HALF_MOON, name: 'Half Moon Bay' } });
        expect(writes()).toEqual([]);
        expect(fakeDb.beaches).toHaveLength(2);
    });

    it('is refused when the arguments make no sense', () => {
        const save = (args: unknown) => TOOLS.propose_save_favourite_beach.args.safeParse(args).success;
        expect(save({ name: 'Mills Beach' })).toBe(true);
        expect(save({})).toBe(false);
        expect(save({ name: 'Mills Beach', facing_direction: 'west' })).toBe(false);
        expect(save({ name: 'Mills Beach', latitude: -38.2 })).toBe(false);
        expect(save({ name: 'Mills Beach', latitude: -138.2, longitude: 145 })).toBe(false);
        expect(TOOLS.propose_remove_favourite_beach.args.safeParse({}).success).toBe(false);
        expect(TOOLS.suggest_beaches.args.safeParse({ date: 'Saturday' }).success).toBe(false);
    });
});

describe('casting a beach card', () => {
    const beach = { name: 'Sunnyside North Beach', region: 'Mount Eliza', latitude: -38.19614, longitude: 145.06625, facingDirection: 'W', popularityTier: 'hidden_gem', vibeNotes: 'quiet' };

    it('saves it as the person left it, once, signed by who cast it, and tells the other screens', async () => {
        const id = crypto.randomUUID();
        const response = await execute({ kind: 'save_favourite_beach', beach }, id);
        expect(response.body.data).toMatchObject({ kind: 'save_favourite_beach', saved: 1, ids: ['new-beach'] });
        await execute({ kind: 'save_favourite_beach', beach }, id);
        const inserts = fakeDb.calls.filter(({ text }) => text.startsWith('INSERT INTO favourite_beaches'));
        expect(inserts).toHaveLength(1);
        expect(inserts[0].params).toEqual([FAMILY, 'Sunnyside North Beach', 'Mount Eliza', 'W', 'quiet', 'hidden_gem', null, null, -38.19614, 145.06625, FAMILY]);
        expect(sockets.sent).toEqual([{ type: 'update', entity: 'spells', action: 'updated' }]);
    });

    it('refuses a beach that was saved meanwhile, or is gone, and writes nothing', async () => {
        const double = await execute({ kind: 'save_favourite_beach', beach: { ...beach, name: 'Half Moon Bay', latitude: null, longitude: null } });
        expect([double.status, double.body.conflicts]).toEqual([409, [{ ref: null, reason: 'beach_already_saved' }]]);
        const gone = await execute({ kind: 'remove_favourite_beach', removal: { beachId: GONE, name: 'Gone' } });
        expect([gone.status, gone.body.conflicts]).toEqual([409, [{ ref: null, reason: 'beach_missing' }]]);
        expect(fakeDb.calls.some(({ text }) => text.startsWith('INSERT'))).toBe(false);
        expect(fakeDb.calls.some(({ text }) => text === 'COMMIT')).toBe(false);
        expect(sockets.sent).toEqual([]);
    });

    it('removes the one on the card, in the family only', async () => {
        const response = await execute({ kind: 'remove_favourite_beach', removal: { beachId: HALF_MOON, name: 'Half Moon Bay' } });
        expect(response.body.data).toMatchObject({ kind: 'remove_favourite_beach', ids: [HALF_MOON] });
        expect(fakeDb.calls.find(({ text }) => text.startsWith('DELETE'))?.params).toEqual([HALF_MOON, FAMILY]);
    });

    it('needs a direction and a whole location', () => {
        const ok = (over: object) => ExecuteRequestSchema.safeParse({ proposalId: crypto.randomUUID(), action: { kind: 'save_favourite_beach', beach: { ...beach, ...over } } }).success;
        expect(ok({})).toBe(true);
        expect(ok({ latitude: null, longitude: null })).toBe(true);
        expect(ok({ latitude: null })).toBe(false);
        expect(ok({ facingDirection: null })).toBe(false);
        expect(ok({ name: ' ' })).toBe(false);
    });
});
