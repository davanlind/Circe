import type { AddressInfo } from 'node:net';
import express from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';

// Cast a Spell with the house, and what it says when something fails. Google
// and PostgreSQL are fakes that record every call; Home Assistant is a real
// WebSocket server on this machine, so what reaches a device is what it heard.

const FAMILY = '11111111-1111-4111-8111-111111111111';

const fakeDb = vi.hoisted(() => ({
    calls: [] as string[],
    /** The devices the parents chose. */
    chosen: [] as Array<{ entity_id: string; label: string | null; room: string | null }>,
    integration: null as null | Record<string, string>,
    failOn: null as RegExp | null,
}));

vi.mock('pg', () => {
    const answer = async (text: string, params: unknown[] = []) => {
        fakeDb.calls.push(text.trim());
        if (fakeDb.failOn?.test(text)) throw Object.assign(new Error('relation "secret_table" does not exist'), { code: '42P01' });
        const rows = /FROM integrations/.test(text) ? (fakeDb.integration ? [fakeDb.integration] : [])
            : /SELECT 1 FROM smart_home_entities/.test(text) ? fakeDb.chosen.filter((row) => row.entity_id === params[1])
                : /FROM smart_home_entities/.test(text) ? fakeDb.chosen.map((row, display_order) => ({ ...row, display_order, pin_to_kiosk: false }))
                    : /FROM users/.test(text) ? [{ name: 'Dave', timezone: null, household_prefs: null }]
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

const google = vi.hoisted(() => ({
    bodies: [] as any[],
    replies: [] as Array<() => Response | Promise<Response>>,
}));
vi.mock('../src/lib/safeFetch', async (original) => ({
    ...(await original<typeof import('../src/lib/safeFetch')>()),
    safeFetch: async (_url: string, init: { body: string }) => {
        google.bodies.push(JSON.parse(init.body));
        const next = google.replies.shift();
        if (!next) throw new Error('Google was asked once more than expected');
        return next();
    },
}));

const session = vi.hoisted(() => ({ authKind: 'session' as 'session' | 'api' }));
vi.mock('../src/middleware/auth', async (original) => ({
    ...(await original<typeof import('../src/middleware/auth')>()),
    authMiddleware: (req: any, _res: any, next: () => void) => {
        req.userId = '11111111-1111-4111-8111-111111111111';
        req.actualUserId = req.userId;
        req.authKind = session.authKind;
        return next();
    },
    isParentAccount: async () => true,
}));

import logger from '../src/lib/logger';
import { setForecastFetcherForTests } from '../src/lib/weather';
import castSpellRoutes from '../src/routes/castSpell';
import { setBeachAskerForTests } from '../src/services/ai/beaches';
import { geminiChatBody } from '../src/services/ai/gemini';
import { safeDetail } from '../src/services/castSpell/failure';
import { ExecuteRequestSchema, READ_TOOLS, TOOLS } from '../src/services/castSpell/schemas';
import { hubOf, startSmartHome, statusOf, stopSmartHome } from '../src/services/smartHome/hubs';
import { encryptCredentials } from '../src/utils/crypto';

const app = express().use(express.json()).use('/api/circe/spells', castSpellRoutes);

const json = (body: unknown, status = 200) => () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const says = (...parts: Array<Record<string, unknown>>) => json({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] });
const calls = (name: string, args: Record<string, unknown> = {}, id?: string) =>
    ({ functionCall: { name, args, ...(id ? { id } : {}) }, thoughtSignature: `sig-${name}` });
const chat = (text: string) => request(app).post('/api/circe/spells/chat').send({ messages: [{ role: 'user', text }] });
const execute = (items: unknown[], proposalId: string = crypto.randomUUID()) =>
    request(app).post('/api/circe/spells/execute').send({ proposalId, action: { kind: 'smart_home_action', items } });
/** What Gemini was told its nth tool call answered, in the last request. */
const toolAnswer = (n = 0) => google.bodies.at(-1).contents.at(-1).parts[n].functionResponse.response;

const item = (entityId: string, service: string, more: Record<string, unknown> = {}) =>
    ({ ref: entityId, entityId, service, brightnessPct: null, temperature: null, expectedState: null, ...more });

// ─── Home Assistant ──────────────────────────────────────────────────────────

const HOUSE = [
    { entity_id: 'light.lounge', state: 'on', attributes: { friendly_name: 'Lounge lamps', supported_color_modes: ['brightness'], brightness: 128 } },
    { entity_id: 'light.porch', state: 'off', attributes: { friendly_name: 'Porch', supported_color_modes: ['onoff'] } },
    { entity_id: 'switch.kettle', state: 'off', attributes: { friendly_name: 'Kettle' } },
    { entity_id: 'scene.movie', state: '2026-12-01T10:00:00Z', attributes: { friendly_name: 'Movie night' } },
    { entity_id: 'script.goodnight', state: 'off', attributes: { friendly_name: 'Goodnight' } },
    { entity_id: 'climate.lounge', state: 'cool', attributes: { friendly_name: 'Split system', temperature: 22, current_temperature: 24.5, min_temp: 16, max_temp: 30 } },
    { entity_id: 'lock.front_door', state: 'locked', attributes: { friendly_name: 'Front door' } },
    { entity_id: 'light.gone', state: 'unavailable', attributes: {} },
    // In Home Assistant, but not chosen by the parents.
    { entity_id: 'lock.safe', state: 'locked', attributes: { friendly_name: 'The safe' } },
    { entity_id: 'light.study', state: 'on', attributes: { friendly_name: 'Study' } },
];
const CHOSEN = [
    { entity_id: 'light.lounge', label: 'The lamps', room: 'Lounge' },
    { entity_id: 'climate.lounge', label: null, room: 'lounge' },
    { entity_id: 'light.porch', label: null, room: 'Entry' },
    { entity_id: 'lock.front_door', label: null, room: 'Entry' },
    { entity_id: 'switch.kettle', label: null, room: 'Kitchen' },
    { entity_id: 'scene.movie', label: null, room: null },
    { entity_id: 'script.goodnight', label: null, room: null },
    { entity_id: 'light.gone', label: null, room: null },
];

let homeAssistant: WebSocketServer;
/** Every call_service Home Assistant received. */
let heard: Array<Record<string, any>> = [];
/** Entities whose commands Home Assistant refuses. */
let broken: string[] = [];

/** Home Assistant reports a change, as it does when someone uses a wall switch. */
const changes = (entity_id: string, state: string) => homeAssistant.clients.forEach((client) => {
    const entity = HOUSE.find((candidate) => candidate.entity_id === entity_id)!;
    client.send(JSON.stringify({
        id: (client as any).subscription, type: 'event',
        event: { event_type: 'state_changed', data: { entity_id, new_state: { ...entity, state } } },
    }));
});

const serverEnv = { ...process.env };

beforeAll(async () => {
    homeAssistant = new WebSocketServer({ port: 0, host: '127.0.0.1', path: '/api/websocket' });
    await new Promise((resolve) => homeAssistant.once('listening', resolve));
    homeAssistant.on('connection', (socket) => {
        const say = (message: unknown) => socket.send(JSON.stringify(message));
        say({ type: 'auth_required' });
        socket.on('message', (data) => {
            const message = JSON.parse(data.toString());
            if (message.type === 'auth') return say({ type: 'auth_ok' });
            if (message.type === 'subscribe_events') (socket as any).subscription = message.id;
            if (message.type === 'call_service') {
                heard.push(message);
                if (broken.includes(message.target.entity_id)) {
                    return say({ id: message.id, type: 'result', success: false, error: { code: 'home_assistant_error', message: 'Bulb is sulking' } });
                }
            }
            return say({ id: message.id, type: 'result', success: true, result: message.type === 'get_states' ? HOUSE : null });
        });
    });
    fakeDb.chosen = CHOSEN;
    fakeDb.integration = {
        family_id: FAMILY,
        base_url: `http://127.0.0.1:${(homeAssistant.address() as AddressInfo).port}/`,
        encrypted_credentials: encryptCredentials({ token: 'long-lived-test-token' }),
    };
    startSmartHome();
    await vi.waitFor(() => expect(statusOf(FAMILY).connection).toBe('online'), { timeout: 5000 });
});
afterAll(async () => {
    stopSmartHome();
    setForecastFetcherForTests(null);
    setBeachAskerForTests(null);
    homeAssistant.clients.forEach((client) => client.terminate());
    await new Promise((resolve) => homeAssistant.close(resolve));
});
beforeEach(() => {
    process.env = { ...serverEnv, GEMINI_API_KEY: 'test-key-not-real' };
    delete process.env.GEMINI_SPELL_MODEL;
    delete process.env.GEMINI_SPELL_FALLBACK_MODEL;
    delete process.env.GEMINI_ENABLE_SEARCH_GROUNDING;
    heard = [];
    broken = [];
    google.bodies.length = 0;
    google.replies.length = 0;
    fakeDb.calls.length = 0;
    fakeDb.chosen = CHOSEN;
    fakeDb.failOn = null;
    session.authKind = 'session';
    setForecastFetcherForTests(async () => { throw new Error('no forecast in tests'); });
    setBeachAskerForTests(async () => { throw new Error('no beaches in tests'); });
});
afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...serverEnv };
});

/** As if Home Assistant were in this state, for one test. */
const connectionIs = (connection: 'offline' | 'auth_failed' | 'connecting') =>
    vi.spyOn(hubOf(FAMILY)!, 'status', 'get').mockReturnValue({ connection, since: null, retryAt: null });

// ─── Gemini 4 Hydrogen's rules ───────────────────────────────────────────────

describe('what is sent to Gemini 4', () => {
    const FORBIDDEN = /minimal|thinking_?budget|"temperature":|"top_?[pk]"|max_?output_?tokens|candidate_?count/i;

    it('keeps to its rules on every step of a turn, and on the fallback model', async () => {
        google.replies.push(
            says(calls('get_smart_home_devices')),
            says(calls('propose_smart_home_action', { actions: [{ service: 'light/turn_off', entity_id: 'light.lounge' }] })),
            json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Slow down' } }, 429),
            says({ text: 'Hello.' }),
        );
        expect((await chat('Lights off')).body.data.fallbackUsed).toBe(true);
        expect(google.bodies).toHaveLength(4);
        for (const body of google.bodies) {
            expect(body.generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'LOW' } });
            // The tools speak of temperatures: the settings are what is checked.
            const { tools: _tools, contents: _contents, systemInstruction: _system, ...settings } = body;
            expect(JSON.stringify(settings)).not.toMatch(FORBIDDEN);
        }
    });

    it('cannot be given a setting by a caller', () => {
        const body = geminiChatBody({
            system: 's', contents: [], tools: [], thinkingLevel: 'MEDIUM',
            ...({ generationConfig: { temperature: 1, maxOutputTokens: 256, thinkingConfig: { thinkingBudget: 0 } } } as object),
        });
        expect(body.generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'MEDIUM' } });
    });

    it('returns the model\'s thoughts and signatures untouched, over several steps', async () => {
        const first = [{ text: 'Thinking', thought: true, thoughtSignature: 'sig-0' }, calls('get_smart_home_devices', {}, 'a'), { functionCall: { name: 'get_tasks', args: {}, id: 'b' } }];
        const second = [{ ...calls('get_shopping_list', {}, 'c'), somethingNew: { kept: true } }];
        google.replies.push(says(...first), says(...second), says({ text: 'Done.' }));
        await chat('Look around');
        const { contents } = google.bodies[2];
        expect(contents.map((content: any) => content.role)).toEqual(['user', 'model', 'user', 'model', 'user']);
        expect(contents[1].parts).toEqual(first);
        expect(contents[3].parts).toEqual(second);
        // Both answers together after both calls, never in between.
        expect(contents[2].parts.map((part: any) => part.functionResponse.id)).toEqual(['a', 'b']);
    });
});

// ─── Tools that fail ─────────────────────────────────────────────────────────

describe('a tool that fails', () => {
    it.each([...READ_TOOLS])('%s answers on an empty household with no forecast', async (name) => {
        fakeDb.chosen = [];
        google.replies.push(says(calls(name, name === 'get_calendar_events' ? { start_date: '2026-12-02', end_date: '2026-12-08' } : {})), says({ text: 'Nothing yet.' }));
        const response = await chat('What is there?');
        expect([response.status, response.body.data.reply]).toEqual([200, 'Nothing yet.']);
        expect(toolAnswer()).not.toHaveProperty('error');
    });

    it.each([...READ_TOOLS])('%s does not end the conversation when the database does not answer', async (name) => {
        fakeDb.failOn = /FROM (?:pantry_items|shopping_items|recipes|appointments|family_members|tasks|spell_rules|favourite_beaches|smart_home_entities|family_posts)/;
        google.replies.push(says(calls(name, name === 'get_calendar_events' ? { start_date: '2026-12-02', end_date: '2026-12-08' } : {})), says({ text: 'I cannot see that now.' }));
        const response = await chat('What is there?');
        expect([response.status, response.body.data.reply]).toEqual([200, 'I cannot see that now.']);
        expect(JSON.stringify(toolAnswer())).toMatch(/cannot be read right now/);
        expect(JSON.stringify(google.bodies)).not.toContain('secret_table');
    });

    it('says what is missing for the beach day, and keeps the half that can be read', async () => {
        google.replies.push(says(calls('get_spells_and_beach_day')), says({ text: 'No forecast.' }));
        await chat('When is beach day?');
        expect(toolAnswer()).toMatchObject({ spells: [], forecast: 'unavailable', next_good_beach_day: null });
        expect(toolAnswer().beach_note).toMatch(/forecast is unavailable/);

        fakeDb.failOn = /FROM favourite_beaches/;
        google.replies.push(says(calls('get_spells_and_beach_day')), says({ text: 'Half.' }));
        await chat('And now?');
        expect(toolAnswer()).toMatchObject({ spells: [], next_good_beach_day: 'cannot be read right now' });
    });

    it('a card that cannot be prepared is told to Gemini, not thrown', async () => {
        fakeDb.failOn = /FROM shopping_items/;
        google.replies.push(says(calls('propose_add_shopping_items', { items: [{ name: 'Milk' }] })), says({ text: 'Not now.' }));
        const response = await chat('Add milk');
        expect([response.status, response.body.data.proposals]).toEqual([200, []]);
        expect(toolAnswer().error).toMatch(/cannot be prepared/);
    });

    it('asks again when Gemini wrote a call badly', async () => {
        google.replies.push(json({ candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] }), says({ text: 'Better.' }));
        expect((await chat('Hello')).body.data.reply).toBe('Better.');
    });
});

// ─── What the drawer is told when it fails ───────────────────────────────────

describe('a failed question', () => {
    const refused = (status: number, error: Record<string, unknown>) => json({ error: { code: status, ...error } }, status);

    it.each([
        ['AI_UNAUTHORIZED', 502, refused(400, { status: 'INVALID_ARGUMENT', message: 'API key not valid.', details: [{ reason: 'API_KEY_INVALID' }] }), 'API_KEY_INVALID'],
        ['AI_MODEL_NOT_FOUND', 502, refused(404, { status: 'NOT_FOUND', message: 'models/gemini-4-hydrogen is not found' }), 'HTTP 404 NOT_FOUND'],
        ['AI_REQUEST_REFUSED', 502, refused(400, { status: 'INVALID_ARGUMENT', message: 'Thinking level is not supported' }), 'Thinking level is not supported'],
        // 503 and 504 go to the fallback model first (castSpell.test.ts).
        ['AI_OVERLOADED', 502, refused(500, { status: 'INTERNAL', message: 'Internal error' }), 'HTTP 500 INTERNAL'],
        ['AI_BLOCKED', 502, json({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }), 'PROHIBITED_CONTENT'],
        ['AI_TRUNCATED', 502, json({ candidates: [{ content: { parts: [{ text: 'hm', thought: true }] }, finishReason: 'MAX_TOKENS' }] }), 'MAX_TOKENS'],
        ['AI_INVALID_RESPONSE', 502, json({ candidates: [{ finishReason: 'STOP' }] }), 'STOP'],
    ] as Array<[string, number, () => Response, string]>)('comes with %s, a safe detail, and the same reference in the log', async (code, status, reply, detail) => {
        const warn = vi.spyOn(logger, 'warn');
        google.replies.push(reply);
        const response = await chat('Hello');
        expect(response.status).toBe(status);
        expect(response.body).toMatchObject({ success: false, error: code });
        expect(response.body.detail).toContain(detail);
        expect(response.text).not.toContain('test-key-not-real');
        expect(warn).toHaveBeenCalledWith('cast_spell.chat_failed', expect.objectContaining({ reference: response.body.reference, code, reason: expect.any(String) }));
    });

    it('logs Google\'s status, reason and model in full', async () => {
        const warn = vi.spyOn(logger, 'warn');
        google.replies.push(refused(400, { status: 'INVALID_ARGUMENT', message: 'Bad schema', details: [{ reason: 'BAD_SCHEMA' }] }));
        await chat('Hello');
        expect(warn).toHaveBeenCalledWith('cast_spell.chat_failed', expect.objectContaining({
            httpStatus: 400, googleStatus: 'INVALID_ARGUMENT', googleReason: 'BAD_SCHEMA', model: 'gemini-4-hydrogen', reason: 'Bad schema',
        }));
    });

    it('keeps Circe\'s own errors out of the browser, and in the log', async () => {
        const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);
        fakeDb.failOn = /FROM users/;
        const response = await chat('Hello');
        expect(response.status).toBe(500);
        expect(response.body).toMatchObject({ error: 'SPELL_INTERNAL', detail: 'Error 42P01' });
        expect(response.text).not.toContain('secret_table');
        expect(error).toHaveBeenCalledWith('cast_spell.chat_failed', expect.objectContaining({ reference: response.body.reference, reason: expect.stringContaining('secret_table') }));
    });

    it('never shows a key, a project number or an address', () => {
        process.env.GEMINI_API_KEY = 'my-own-key';
        const shown = safeDetail('my-own-key AIzaSyA1234567890abcdef projects/123456789 see https://console.cloud.google.com/apis?project=987654321');
        expect(shown).toBe('[key] [key] projects/[id] see console.cloud.google.com');
        expect(safeDetail('x'.repeat(900)).length).toBeLessThanOrEqual(220);
    });
});

// ─── get_smart_home_devices ──────────────────────────────────────────────────

describe('get_smart_home_devices', () => {
    const look = async (args: Record<string, unknown> = {}) => {
        google.replies.push(says(calls('get_smart_home_devices', args)), says({ text: 'There.' }));
        const response = await chat('What is on?');
        expect(response.body.data.toolsUsed).toEqual(['get_smart_home_devices']);
        return toolAnswer();
    };

    it('gives the chosen devices by room, with their own names and live states', async () => {
        const answer = await look();
        expect(answer.home_assistant).toBe('online');
        expect(answer.rooms.map((room: any) => [room.room, room.devices.length])).toEqual([['Lounge', 2], ['Entry', 2], ['Kitchen', 1], ['no room', 3]]);
        expect(answer.rooms[0].devices).toEqual([
            { entity_id: 'light.lounge', name: 'The lamps', kind: 'light', state: 'on', brightness_pct: 50, dimmable: true },
            { entity_id: 'climate.lounge', name: 'Split system', kind: 'climate', state: 'cool', temperature: { unit: '°C', now: 24.5, set_to: 22, min: 16, max: 30 } },
        ]);
        expect(answer.rooms[3].devices[2]).toMatchObject({ entity_id: 'light.gone', reachable: false });
    });

    it('never mentions what the parents did not choose, nor the way to Home Assistant', async () => {
        await look();
        const told = JSON.stringify(google.bodies);
        expect(told).not.toMatch(/lock\.safe|The safe|light\.study|Study|long-lived-test-token|127\.0\.0\.1/);
    });

    it('can be narrowed to a kind, a room or a name', async () => {
        expect((await look({ kind: 'lock' })).rooms).toHaveLength(1);
        expect((await look({ room: 'lounge' })).rooms[0].devices).toHaveLength(2);
        expect((await look({ query: 'lamp' })).rooms[0].devices).toHaveLength(1);
    });

    it.each(['offline', 'auth_failed', 'connecting'] as const)('says so when Home Assistant is %s', async (connection) => {
        connectionIs(connection);
        const answer = await look();
        expect(answer.home_assistant).toBe(connection);
        expect(answer.note).toEqual(expect.any(String));
        expect(answer).not.toHaveProperty('error');
    });

    it('says so when it is not set up, or when nothing was chosen', async () => {
        fakeDb.chosen = [];
        expect(await look()).toMatchObject({ home_assistant: 'online', rooms: [], nothing_chosen: expect.stringContaining('Settings > Smart Home') });
        const hubs = await import('../src/services/smartHome/hubs');
        hubs.stopSmartHome();
        try {
            expect(await look()).toMatchObject({ home_assistant: 'unconfigured', note: expect.stringContaining('Integrations') });
        } finally {
            startSmartHome();
            await vi.waitFor(() => expect(statusOf(FAMILY).connection).toBe('online'), { timeout: 5000 });
        }
    });
});

// ─── propose_smart_home_action ───────────────────────────────────────────────

describe('propose_smart_home_action', () => {
    const propose = async (actions: unknown[]) => {
        google.replies.push(says(calls('propose_smart_home_action', { actions })), says({ text: 'Ready.' }));
        return (await chat('Please')).body.data;
    };

    it('makes a card for each of the eight services, and sends nothing', async () => {
        const together = await propose([
            { service: 'light/turn_on', entity_id: 'light.lounge', brightness_pct: '40' },
            { service: 'light/turn_off', entity_id: 'light.porch' },
            { service: 'switch/toggle', entity_id: 'switch.kettle' },
            { service: 'scene/turn_on', entity_id: 'scene.movie' },
            { service: 'script/turn_on', entity_id: 'script.goodnight' },
            { service: 'climate/set_temperature', entity_id: 'climate.lounge', temperature: 21.5 },
        ]);
        expect(together.proposals).toHaveLength(1);
        expect(together.proposals[0].items).toHaveLength(6);
        expect(together.proposals[0].items[0]).toMatchObject({ name: 'The lamps', room: 'Lounge', state: 'on', brightnessPct: 40, dimmable: true });
        expect(together.proposals[0].items[2]).toMatchObject({ expectedState: 'off' });
        for (const service of ['lock/lock', 'lock/unlock']) {
            const { proposals } = await propose([{ service, entity_id: 'lock.front_door' }]);
            expect(proposals[0].items[0]).toMatchObject({ service, name: 'Front door' });
            // Only a person can confirm.
            expect(proposals[0].items[0]).not.toHaveProperty('confirmed');
        }
        expect(heard).toEqual([]);
        expect(fakeDb.calls.every((sql) => /^SELECT\b/i.test(sql))).toBe(true);
    });

    it('makes no card for a device the parents did not choose, whether or not the house has it', async () => {
        const answers = [];
        for (const entity_id of ['light.study', 'light.made_up']) {
            expect((await propose([{ service: 'light/turn_off', entity_id }])).proposals).toEqual([]);
            answers.push(JSON.stringify(google.bodies.at(-1).contents.at(-1).parts[0].functionResponse.response).replace(entity_id, '*'));
        }
        expect(answers[0]).toBe(answers[1]);
        expect(answers[0]).toContain('no_card_made');
        const { proposals } = await propose([{ service: 'light/turn_off', entity_id: 'light.lounge' }, { service: 'light/turn_off', entity_id: 'light.study' }]);
        expect(proposals[0].items.map((line: any) => line.entityId)).toEqual(['light.lounge']);
    });

    it('refuses what makes no sense, and tells Gemini why', () => {
        const ok = (...actions: unknown[]) => TOOLS.propose_smart_home_action.args.safeParse({ actions }).success;
        expect(ok({ service: 'lock/unlock', entity_id: 'light.lounge' })).toBe(false);
        expect(ok({ service: 'homeassistant/restart', entity_id: 'light.lounge' })).toBe(false);
        expect(ok({ service: 'light/turn_on', entity_id: 'light.lounge', brightness_pct: 0 })).toBe(false);
        expect(ok({ service: 'climate/set_temperature', entity_id: 'climate.lounge' })).toBe(false);
        expect(ok({ service: 'lock/unlock', entity_id: 'lock.front_door' }, { service: 'light/turn_on', entity_id: 'light.lounge' })).toBe(false);
        expect(ok({ service: 'light/turn_on', entity_id: 'light.lounge' }, { service: 'light/turn_off', entity_id: 'light.lounge' })).toBe(false);
        expect(ok({ service: 'lock/unlock', entity_id: 'lock.front_door' })).toBe(true);
    });

    it.each([
        [{ service: 'light/turn_on', entity_id: 'light.porch', brightness_pct: 50 }, 'cannot be dimmed'],
        [{ service: 'light/turn_on', entity_id: 'light.gone' }, 'cannot be reached'],
        [{ service: 'climate/set_temperature', entity_id: 'climate.lounge', temperature: 45 }, 'out of range'],
    ])('explains %j', async (action, why) => {
        expect((await propose([action])).proposals).toEqual([]);
        expect(JSON.stringify(google.bodies.at(-1).contents.at(-1))).toContain(why);
    });

    it('makes no card while Home Assistant is away', async () => {
        connectionIs('offline');
        expect((await propose([{ service: 'light/turn_off', entity_id: 'light.lounge' }])).proposals).toEqual([]);
        expect(JSON.stringify(google.bodies.at(-1).contents.at(-1))).toContain('home_assistant_unavailable');
    });
});

// ─── Cast ────────────────────────────────────────────────────────────────────

describe('casting a smart home card', () => {
    it('sends the confirmed actions through the bridge, once each', async () => {
        const id = crypto.randomUUID();
        const items = [item('light.lounge', 'light/turn_on', { brightnessPct: 40 }), item('scene.movie', 'scene/turn_on'), item('climate.lounge', 'climate/set_temperature', { temperature: 21 })];
        const response = await execute(items, id);
        expect(response.status).toBe(200);
        expect(response.body.data).toEqual({ kind: 'smart_home_action', saved: 3, ids: ['light.lounge', 'scene.movie', 'climate.lounge'], pendingApproval: false });
        expect((await execute(items, id)).status).toBe(200);
        expect(heard.map(({ domain, service, service_data }) => [domain, service, service_data])).toEqual([
            ['light', 'turn_on', { brightness_pct: 40 }],
            ['scene', 'turn_on', {}],
            ['climate', 'set_temperature', { temperature: 21 }],
        ]);
    });

    it('moves a lock only when a person confirmed it', async () => {
        for (const service of ['lock/lock', 'lock/unlock']) {
            for (const more of [{}, { confirmed: false }]) {
                const response = await execute([item('lock.front_door', service, more)]);
                expect([response.status, response.body.error]).toEqual([428, 'confirmation_required']);
            }
        }
        expect(heard).toEqual([]);
        expect((await execute([item('lock.front_door', 'lock/unlock', { confirmed: true })])).status).toBe(200);
        expect(heard).toEqual([expect.objectContaining({ domain: 'lock', service: 'unlock', target: { entity_id: 'lock.front_door' } })]);
    });

    it('refuses a lock beside anything else, even confirmed', async () => {
        const response = await execute([item('lock.front_door', 'lock/unlock', { confirmed: true }), item('light.lounge', 'light/turn_off')]);
        expect([response.status, response.body.error]).toEqual([400, 'invalid_request']);
        expect(ExecuteRequestSchema.safeParse({ proposalId: crypto.randomUUID(), action: { kind: 'smart_home_action', items: [item('light.lounge', 'lock/unlock', { confirmed: true })] } }).success).toBe(false);
        expect(heard).toEqual([]);
    });

    it('holds to the list in Settings > Smart Home, whatever the request says: all or nothing', async () => {
        const response = await execute([item('light.lounge', 'light/turn_off'), item('light.study', 'light/turn_off')]);
        expect(response.status).toBe(409);
        expect(response.body.conflicts).toEqual([{ ref: 'light.study', reason: 'device_not_selected' }]);
        expect((await execute([item('lock.safe', 'lock/unlock', { confirmed: true })])).status).toBe(409);
        // Removed in Settings after the card was made.
        fakeDb.chosen = CHOSEN.filter((row) => row.entity_id !== 'light.lounge');
        expect((await execute([item('light.lounge', 'light/turn_off')])).status).toBe(409);
        expect(heard).toEqual([]);
    });

    it('does not flip a switch that was flipped since the card was made', async () => {
        changes('switch.kettle', 'on');
        await vi.waitFor(() => expect(hubOf(FAMILY)!.state('switch.kettle')?.state).toBe('on'));
        const response = await execute([item('switch.kettle', 'switch/toggle', { expectedState: 'off' })]);
        expect([response.status, response.body.conflicts]).toEqual([409, [{ ref: 'switch.kettle', reason: 'device_changed' }]]);
        expect(heard).toEqual([]);
        changes('switch.kettle', 'off');
        await vi.waitFor(() => expect(hubOf(FAMILY)!.state('switch.kettle')?.state).toBe('off'));
        expect((await execute([item('switch.kettle', 'switch/toggle', { expectedState: 'off' })])).status).toBe(200);
    });

    it('says which device did not do it, or why none did', async () => {
        broken = ['light.porch'];
        const some = await execute([item('light.porch', 'light/turn_on'), item('light.lounge', 'light/turn_off')]);
        expect([some.status, some.body.data.saved, some.body.data.failed]).toEqual([200, 1, [{ ref: 'light.porch', reason: 'home_assistant_refused' }]]);
        const id = crypto.randomUUID();
        const none = await execute([item('light.porch', 'light/turn_on')], id);
        expect([none.status, none.body.error]).toEqual([502, 'home_assistant_refused']);
        broken = [];
        expect((await execute([item('light.porch', 'light/turn_on')], id)).status).toBe(200);
    });

    it('answers home_assistant_offline, and sends nothing, while the house is away', async () => {
        connectionIs('offline');
        const response = await execute([item('light.lounge', 'light/turn_off')]);
        expect([response.status, response.body.error]).toEqual([503, 'home_assistant_offline']);
        expect(heard).toEqual([]);
    });

    it('is closed to API tokens, which may not use /api/smart-home either', async () => {
        session.authKind = 'api';
        const response = await execute([item('lock.front_door', 'lock/unlock', { confirmed: true })]);
        expect([response.status, response.body.error]).toEqual([403, 'api_token_forbidden']);
        google.replies.push(says(calls('get_smart_home_devices'), calls('propose_smart_home_action', { actions: [{ service: 'light/turn_off', entity_id: 'light.lounge' }] })), says({ text: 'No.' }));
        expect((await chat('Lights?')).body.data.proposals).toEqual([]);
        expect(JSON.stringify(google.bodies[0].tools)).not.toContain('smart_home');
        expect([toolAnswer(0), toolAnswer(1)]).toEqual([{ error: 'unknown_tool' }, { error: 'unknown_tool' }]);
        expect(heard).toEqual([]);
    });
});
