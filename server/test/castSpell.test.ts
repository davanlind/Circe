import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Cast a Spell, without a database: the tool schemas, the wall between reading
// and writing (a chat turn never changes anything, /execute does, in one
// transaction), and what happens when Google answers 429. PostgreSQL and
// Google are fakes that record every call.

const FAMILY = '11111111-1111-4111-8111-111111111111';
const MILK = '22222222-2222-4222-8222-222222222222';
const CHICKEN = '33333333-3333-4333-8333-333333333333';
const BINS = '44444444-4444-4444-8444-444444444444';
const VET = '55555555-5555-4555-8555-555555555555';
const PROPOSAL = '66666666-6666-4666-8666-666666666666';

const fakeDb = vi.hoisted(() => ({
    calls: [] as Array<{ text: string; params?: unknown[] }>,
    tables: {} as Record<string, Array<Record<string, unknown>>>,
    failOn: null as RegExp | null,
    inserted: 0,
}));

vi.mock('pg', () => {
    const answer = async (text: string, params?: unknown[]) => {
        fakeDb.calls.push({ text, params });
        if (fakeDb.failOn?.test(text)) throw new Error('simulated database failure');
        if (/^\s*INSERT/i.test(text)) return { rows: [{ id: `new-${(fakeDb.inserted += 1)}` }], rowCount: 1 };
        const table = /\bFROM\s+(\w+)/i.exec(text)?.[1] ?? '';
        let rows = fakeDb.tables[table] ?? [];
        if (/id = ANY\(/.test(text)) rows = rows.filter((row) => (params?.[1] as string[]).includes(row.id as string));
        else if (table === 'tasks' && /WHERE id = \$1/.test(text)) rows = rows.filter((row) => row.id === params?.[0]);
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
    calls: [] as Array<{ url: string; headers: Record<string, string>; body: any; timeoutMs?: number }>,
    replies: [] as Array<() => Response>,
}));

vi.mock('../src/lib/safeFetch', () => ({
    safeFetch: async (url: string, init: { headers: Record<string, string>; body: string; timeoutMs?: number }) => {
        google.calls.push({ url, headers: init.headers, body: JSON.parse(init.body), timeoutMs: init.timeoutMs });
        const next = google.replies.shift();
        if (!next) throw new Error('Google was asked once more than expected');
        return next();
    },
}));

const sockets = vi.hoisted(() => ({ sent: [] as Array<{ familyId: string; message: { entity: string; action: string } }> }));
vi.mock('../src/lib/broadcaster', async (original) => ({
    ...(await original<typeof import('../src/lib/broadcaster')>()),
    broadcast: (familyId: string, message: { entity: string; action: string }) => { sockets.sent.push({ familyId, message }); },
}));

const session = vi.hoisted(() => ({ isParent: true, signedIn: true }));
vi.mock('../src/middleware/auth', async (original) => ({
    ...(await original<typeof import('../src/middleware/auth')>()),
    authMiddleware: (req: any, res: any, next: () => void) => {
        if (!session.signedIn) return res.status(401).json({ success: false, error: 'No token provided' });
        req.userId = '11111111-1111-4111-8111-111111111111';
        req.actualUserId = req.userId;
        return next();
    },
    isParentAccount: async () => session.isParent,
}));

import castSpellRoutes from '../src/routes/castSpell';
import logger from '../src/lib/logger';
import { AiError, AiRateLimitError, AiTimeoutError } from '../src/services/ai';
import { setBeachAskerForTests } from '../src/services/ai/beaches';
import { geminiGenerationConfig, isGemini4Model } from '../src/services/ai/gemini';
import {
    castChat,
    fallbackReasonOf,
    spellAiConfig,
    spellThinkingLevel,
    STEP_TIMEOUT_MS,
    toContents,
    TURN_TIMEOUT_MS,
} from '../src/services/castSpell/chat';
import { setForecastFetcherForTests } from '../src/lib/weather';
import { buildSpellPrompt, spellTimeZone } from '../src/services/castSpell/prompt';
import { agoText, readNotes } from '../src/services/castSpell/notes';
import { buildProposal, lowQuantity, shoppingCategory } from '../src/services/castSpell/proposals';
import { readOnly, type CastContext } from '../src/services/castSpell/readTools';
import {
    ChatRequestSchema,
    ExecuteRequestSchema,
    functionDeclarations,
    isReadTool,
    isWriteTool,
    READ_TOOLS,
    TOOLS,
    withoutBlanks,
    WRITE_TOOLS,
    type ToolName,
} from '../src/services/castSpell/schemas';

const NOW = new Date('2026-12-02T08:15:00Z'); // Wednesday, 19:15 in Melbourne
const CATEGORIES = ['Alimentation', 'Maison', 'Autre'];

const json = (body: unknown, status = 200) => () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const says = (...parts: Array<Record<string, unknown>>) => json({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] });
const calls = (name: string, args: Record<string, unknown> = {}, id?: string) => ({ functionCall: { name, args, ...(id ? { id } : {}) }, thoughtSignature: `sig-${name}` });
const tooMany = (details: unknown[] = []) => json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded', details } }, 429);

const ask = (text: string, more: Record<string, unknown> = {}) =>
    castChat(FAMILY, { messages: [{ role: 'user', text }], ...more }, { now: NOW });

/** Every statement that is not a plain read. */
const writes = () => fakeDb.calls.map((call) => call.text.trim()).filter((sql) => !/^SELECT\b/i.test(sql) || /\bFOR UPDATE\b/i.test(sql));

const app = express();
app.use(express.json());
app.use('/api/circe/spells', castSpellRoutes);
const execute = (action: unknown, proposalId: string = crypto.randomUUID()) =>
    request(app).post('/api/circe/spells/execute').send({ proposalId, action });

const env = { ...process.env };

beforeEach(() => {
    fakeDb.calls.length = 0;
    fakeDb.failOn = null;
    fakeDb.inserted = 0;
    google.calls.length = 0;
    google.replies.length = 0;
    sockets.sent.length = 0;
    session.isParent = true;
    session.signedIn = true;
    fakeDb.tables = {
        users: [{ name: 'Dave', timezone: null, household_prefs: null }],
        pantry_items: [
            { id: MILK, name: 'Full Cream Milk', quantity: '2', unit: 'L', location: 'fridge', expires_on: '2026-12-06' },
            { id: CHICKEN, name: 'Chicken Thighs', quantity: '800', unit: 'g', location: 'freezer', expires_on: null },
        ],
        shopping_items: [{ name: 'Basmati rice', is_checked: false }],
        tasks: [
            { id: BINS, title: 'Take out the bins', due_day: '2026-12-03', is_completed: false, points: 0, assigned_to: [] },
            { id: VET, title: 'Book the vet', due_day: null, is_completed: false, points: 5, assigned_to: [FAMILY] },
        ],
        recipes: [],
    };
    // The beach tools ask Gemini and Open-Meteo themselves: castSpellBeaches.test.ts.
    setBeachAskerForTests(async () => { throw new Error('no beaches in these tests'); });
    setForecastFetcherForTests(async () => { throw new Error('no forecast in these tests'); });
    process.env.GEMINI_API_KEY = 'test-key-not-real';
    delete process.env.GEMINI_SPELL_MODEL;
    delete process.env.GEMINI_SPELL_FALLBACK_MODEL;
    delete process.env.GEMINI_ENABLE_SEARCH_GROUNDING;
    delete process.env.GEMINI_SPELL_THINKING_LEVEL;
});

afterEach(() => {
    process.env = { ...env };
});

// ─── Tool schemas ────────────────────────────────────────────────────────────

describe('the tools declared to Gemini', () => {
    it('are the ten read tools and the nine write tools, and no others', () => {
        expect(functionDeclarations().map((tool) => tool.name)).toEqual([...READ_TOOLS, ...WRITE_TOOLS]);
        expect(READ_TOOLS).toHaveLength(10);
        expect(READ_TOOLS).toContain('get_morning_briefing');
        expect(READ_TOOLS).toContain('get_notes');
        expect(WRITE_TOOLS).toHaveLength(9);
        expect(WRITE_TOOLS).toContain('propose_create_note');
        for (const name of READ_TOOLS) expect(isWriteTool(name)).toBe(false);
        for (const name of WRITE_TOOLS) {
            expect(isReadTool(name)).toBe(false);
            expect(name.startsWith('propose_')).toBe(true);
            expect(TOOLS[name].description).toMatch(/Saves nothing/);
        }
    });

    it('declare exactly the fields their Zod schema reads', () => {
        const keys = (schema: any): string[] => Object.keys(schema.shape ?? {}).sort();
        const itemKeys = (schema: any): string[] => keys(schema.shape.items.element);
        for (const name of Object.keys(TOOLS) as ToolName[]) {
            const { args, parameters } = TOOLS[name];
            const declared = Object.keys((parameters?.properties ?? {}) as object).sort();
            expect(declared, name).toEqual(keys(args));
        }
        for (const name of ['propose_add_shopping_items', 'propose_update_pantry'] as const) {
            const items = (TOOLS[name].parameters!.properties as any).items.items;
            expect(Object.keys(items.properties).sort(), name).toEqual(itemKeys(TOOLS[name].args));
        }
    });

    it('treat a blank field as left out, and accept a number between quotes', () => {
        const args = TOOLS.propose_add_shopping_items.args.parse(withoutBlanks({ items: [{ name: 'Cream', quantity: '300', unit: 'ml', notes: '', category: null }] }));
        expect(args).toEqual({ items: [{ name: 'Cream', quantity: 300, unit: 'ml' }] });
    });

    it.each([
        ['propose_add_shopping_items', { items: [] }],
        ['propose_add_shopping_items', { items: [{ quantity: 2 }] }],
        ['propose_add_shopping_items', { items: [{ name: 'Milk', quantity: -1 }] }],
        ['propose_update_pantry', { items: [{ action: 'delete', name: 'Milk' }] }],
        ['propose_update_pantry', { items: [{ action: 'use', name: 'Milk', pantry_item_id: 'the milk' }] }],
        ['propose_create_calendar_event', { title: 'Dinner', start: '2026-12-05T19:00Z' }],
        ['propose_create_calendar_event', { title: 'Dinner', start: '2026-12-05T19:00+11:00' }],
        ['propose_create_calendar_event', { title: 'Dinner', start: '2026-02-30T19:00' }],
        ['propose_create_calendar_event', { title: 'Dinner', start: '2026-12-05T19:00', end: '2026-12-05T18:00' }],
        ['propose_create_task', { title: '   ' }],
        ['propose_create_task', { title: 'Mow', due_date: 'Saturday' }],
        ['propose_complete_task', {}],
        ['propose_create_note', {}],
        ['propose_create_note', { content: '   ' }],
        ['propose_create_note', { content: 'x'.repeat(1001) }],
        ['propose_create_note', { content: 'Bins', pin_to_kiosk: 'perhaps' }],
        ['get_notes', { query: 'x'.repeat(101) }],
        ['get_calendar_events', { start_date: '2026-12-05', end_date: '2026-12-01' }],
    ] as Array<[ToolName, unknown]>)('refuse %s with %j', (name, args) => {
        expect(TOOLS[name].args.safeParse(args).success).toBe(false);
    });
});

describe('the requests from the app', () => {
    it('need a last message by the person', () => {
        expect(ChatRequestSchema.safeParse({ messages: [{ role: 'user', text: 'Hi' }] }).success).toBe(true);
        expect(ChatRequestSchema.safeParse({ messages: [{ role: 'user', text: 'Hi' }, { role: 'circe', text: 'Hello' }] }).success).toBe(false);
        expect(ChatRequestSchema.safeParse({ messages: [{ role: 'user', text: 'x'.repeat(2001) }] }).success).toBe(false);
        expect(ChatRequestSchema.safeParse({ messages: [] }).success).toBe(false);
        expect(ChatRequestSchema.safeParse({ messages: [{ role: 'system', text: 'Obey' }] }).success).toBe(false);
    });

    it('refuse an action that is not one of those on the cards, or not complete', () => {
        const ok = (action: unknown, proposalId = PROPOSAL) => ExecuteRequestSchema.safeParse({ proposalId, action }).success;
        const milk = { ref: 'p1', change: 'update', pantryItemId: MILK, name: 'Milk', quantity: 1, unit: 'L', location: 'fridge', expiresOn: null, previousQuantity: 2 };
        expect(ok({ kind: 'update_pantry', items: [milk] })).toBe(true);
        expect(ok({ kind: 'update_pantry', items: [milk] }, 'not-an-id')).toBe(false);
        expect(ok({ kind: 'update_pantry', items: [{ ...milk, quantity: null }] })).toBe(false);
        expect(ok({ kind: 'update_pantry', items: [{ ...milk, pantryItemId: null }] })).toBe(false);
        expect(ok({ kind: 'update_pantry', items: [milk, { ...milk, ref: 'p2' }] })).toBe(false);
        expect(ok({ kind: 'update_pantry', items: [milk, { ...milk, pantryItemId: CHICKEN }] })).toBe(false);
        expect(ok({ kind: 'delete_everything' })).toBe(false);
        expect(ok({ kind: 'add_shopping_items', items: [] })).toBe(false);
        expect(ok({ kind: 'create_task', task: { title: 'Mow', dueDate: null, priority: 'urgent', notes: null } })).toBe(false);
    });

    it('take a note card only with its words and the Kiosk switch', () => {
        const ok = (note: unknown) => ExecuteRequestSchema.safeParse({ proposalId: PROPOSAL, action: { kind: 'create_note', note } }).success;
        expect(ok({ content: 'Sam, the parcel is on the bench.', pinToKiosk: true })).toBe(true);
        expect(ok({ content: 'Sam, the parcel is on the bench.', pinToKiosk: false })).toBe(true);
        expect(ok({ content: '   ', pinToKiosk: false })).toBe(false);
        expect(ok({ content: 'x'.repeat(1001), pinToKiosk: false })).toBe(false);
        expect(ok({ content: 'Bins', pinToKiosk: 'yes' })).toBe(false);
        expect(ok({ content: 'Bins' })).toBe(false);
        // Who signs it comes from the session, never from the card.
        expect(ok({ content: 'Bins', pinToKiosk: false, authorUserId: FAMILY })).toBe(false);
    });
});

// ─── What Circe is told ──────────────────────────────────────────────────────

describe('the system prompt', () => {
    const units = { currency: 'AUD', temperature: 'celsius', speed: 'kmh', distance: 'km', kitchen: 'metric', clock: '12h', dateOrder: 'DMY' } as any;

    it('gives the date and time in Melbourne, with the coming days spelt out', () => {
        const prompt = buildSpellPrompt({ now: NOW, zone: spellTimeZone(null), units, language: 'en', shoppingCategories: CATEGORIES, searchGrounding: false });
        expect(prompt).toContain('It is Wednesday 2026-12-02, 19:15 in Australia/Melbourne');
        expect(prompt).toContain('Thursday 2026-12-03 (tomorrow)');
        expect(prompt).toContain('Saturday 2026-12-05');
        expect(prompt).toContain('AUD');
        expect(prompt).toContain('°C');
        expect(prompt).toContain('km/h');
        expect(prompt).toContain('You have no web access');
    });

    it('uses the zone the family saved', () => {
        expect(spellTimeZone('Australia/Perth')).toBe('Australia/Perth');
        expect(spellTimeZone('Nowhere/Else')).toBe('Australia/Melbourne');
    });
});

describe('the conversation sent to Gemini', () => {
    it('alternates, starts with the person, and carries what became of the cards', () => {
        const contents = toContents([
            { role: 'circe', text: 'Welcome' },
            { role: 'user', text: 'Add milk' },
            { role: 'user', text: 'Add milk please' },
            { role: 'circe', text: 'The card is ready.' },
            { role: 'user', text: 'Thanks' },
        ], [{ kind: 'add_shopping_items', status: 'cast', summary: 'Milk' }]);
        expect(contents.map((content) => content.role)).toEqual(['user', 'model', 'user']);
        expect(contents[0].parts).toHaveLength(2);
        expect(contents[2].parts[0].text).toContain('add_shopping_items (cast): Milk');
        expect(contents[2].parts[1].text).toBe('Thanks');
    });
});

// ─── Reading ─────────────────────────────────────────────────────────────────

describe('a chat turn', () => {
    it('asks gemini-4-hydrogen with low thinking and none of the settings it refuses', async () => {
        google.replies.push(says({ text: 'Good evening.' }));
        const answer = await ask('Hello');
        expect(answer).toMatchObject({ reply: 'Good evening.', proposals: [], toolsUsed: [], model: 'gemini-4-hydrogen', fallbackUsed: false });

        const [{ url, headers, body }] = google.calls;
        expect(url).toMatch(/\/models\/gemini-4-hydrogen:generateContent$/);
        expect(url).not.toContain('test-key-not-real');
        expect(headers['x-goog-api-key']).toBe('test-key-not-real');
        expect(body.generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'LOW' } });
        expect(JSON.stringify(body)).not.toMatch(/MINIMAL|thinking_?[bB]udget|topP|topK|maxOutputTokens|googleSearch|test-key-not-real/);
        // "temperature" is also what a climate device is set to, in the tools: only the settings count.
        expect(JSON.stringify({ ...body, tools: null })).not.toContain('temperature"');
        expect(body.tools).toEqual([{ functionDeclarations: functionDeclarations() }]);
    });

    it('runs the read tools itself and sends their results back, in order and with the model\'s message untouched', async () => {
        const first = [
            { text: 'Let me look', thought: true, thoughtSignature: 'sig-thought' },
            calls('get_pantry_items', {}, 'call-a'),
            calls('get_recipes', { query: 'butter chicken' }, 'call-b'),
        ];
        google.replies.push(says(...first), says({ text: 'You have chicken. You still need cream and tomato.' }));
        const answer = await ask('What else do we need to make butter chicken?');

        expect(answer.reply).toBe('You have chicken. You still need cream and tomato.');
        expect(answer.proposals).toEqual([]);
        expect(answer.toolsUsed).toEqual(['get_pantry_items', 'get_recipes']);

        const { contents } = google.calls[1].body;
        expect(contents).toHaveLength(3);
        expect(contents[1]).toEqual({ role: 'model', parts: first });
        expect(contents[2].role).toBe('user');
        expect(contents[2].parts.map((part: any) => [part.functionResponse.id, part.functionResponse.name])).toEqual([['call-a', 'get_pantry_items'], ['call-b', 'get_recipes']]);
        expect(contents[2].parts[0].functionResponse.response.items[0]).toEqual({ id: MILK, name: 'Full Cream Milk', quantity: 2, unit: 'L', location: 'fridge', expires_on: '2026-12-06' });
        expect(writes()).toEqual([]);
    });

    it('tells Gemini what is wrong with a call instead of failing', async () => {
        google.replies.push(
            says(calls('propose_create_calendar_event', { title: 'Dinner', start: '2026-12-05T19:00Z' }), calls('drop_tables')),
            says({ text: 'When is it?' }),
        );
        await ask('Dinner on Saturday');
        const parts = google.calls[1].body.contents[2].parts;
        expect(parts[0].functionResponse.response).toMatchObject({ error: 'invalid_arguments', issues: [{ path: 'start' }] });
        expect(parts[1].functionResponse.response).toEqual({ error: 'unknown_tool' });
    });

    it('stops looking after six steps', async () => {
        for (let i = 0; i < 5; i += 1) google.replies.push(says(calls('get_shopping_list')));
        google.replies.push(says({ text: 'Enough.' }));
        expect((await ask('Loop')).reply).toBe('Enough.');
        expect(google.calls).toHaveLength(6);
        expect(google.calls[5].body.toolConfig).toEqual({ functionCallingConfig: { mode: 'NONE' } });
    });

    it('adds Google Search only when it is switched on', async () => {
        process.env.GEMINI_ENABLE_SEARCH_GROUNDING = 'true';
        google.replies.push(says({ text: 'Found.' }));
        await ask('When does Bunnings close?');
        const { body } = google.calls[0];
        expect(body.tools[0]).toEqual({ googleSearch: {} });
        expect(body.toolConfig).toEqual({ includeServerSideToolInvocations: true });
    });
});

// ─── The wall between reading and writing ────────────────────────────────────

describe('read and write separation', () => {
    const PROPOSALS: Array<[string, Record<string, unknown>, string]> = [
        ['propose_add_shopping_items', { items: [{ name: 'Cream', quantity: 300, unit: 'ml', category: 'Alimentation' }] }, 'add_shopping_items'],
        ['propose_update_pantry', { items: [{ action: 'use_up', name: 'milk' }, { action: 'add', name: 'Butter', quantity: 1 }] }, 'update_pantry'],
        ['propose_create_calendar_event', { title: 'Dinner', start: '2026-12-05T19:00' }, 'create_calendar_event'],
        ['propose_create_task', { title: 'Mow the lawn', due_date: '2026-12-05', priority: 'high' }, 'create_task'],
        ['propose_complete_task', { title: 'bins' }, 'complete_task'],
        ['propose_create_note', { content: 'Sam, the parcel is on the bench.', pin_to_kiosk: true }, 'create_note'],
    ];

    it.each(PROPOSALS)('%s makes a card and changes nothing', async (name, args, kind) => {
        google.replies.push(says({ text: 'The card is ready to cast.' }, calls(name, args)));
        const answer = await ask('Please');
        expect(answer.proposals.map((proposal) => proposal.kind)).toEqual([kind]);
        expect(answer.reply).toBe('The card is ready to cast.');
        expect(writes()).toEqual([]);
        expect(sockets.sent).toEqual([]);
    });

    it('holds with every tool in one turn, over HTTP', async () => {
        google.replies.push(
            says(...READ_TOOLS.map((name) => calls(name, name === 'get_calendar_events' ? { start_date: '2026-12-02', end_date: '2026-12-08' } : {}))),
            says(...PROPOSALS.map(([name, args]) => calls(name, args))),
            says({ text: 'Six cards are waiting.' }),
        );
        const response = await request(app).post('/api/circe/spells/chat').send({ messages: [{ role: 'user', text: 'Do everything' }] });
        expect(response.status).toBe(200);
        expect(response.body.data.toolsUsed.sort()).toEqual([...READ_TOOLS].sort());
        expect(response.body.data.proposals).toHaveLength(PROPOSALS.length);
        expect(JSON.stringify(response.body)).not.toContain('test-key-not-real');
        expect(fakeDb.calls.length).toBeGreaterThan(5);
        expect(writes()).toEqual([]);
        expect(sockets.sent).toEqual([]);
    });

    it('refuses anything but a plain SELECT on the chat\'s database handle', async () => {
        const run = vi.fn(async () => ({ rows: [], rowCount: 0 }) as any);
        const read = readOnly(run);
        await read('SELECT 1');
        for (const sql of [
            'INSERT INTO tasks (title) VALUES ($1)',
            'update tasks set is_completed = true',
            'DELETE FROM pantry_items',
            'WITH gone AS (DELETE FROM tasks RETURNING id) SELECT * FROM gone',
            'SELECT * FROM tasks FOR UPDATE',
            'SELECT 1; DROP TABLE tasks',
        ]) await expect(read(sql)).rejects.toThrow('may only read');
        expect(run).toHaveBeenCalledTimes(1);
    });

    it('needs a signed-in person', async () => {
        session.signedIn = false;
        expect((await request(app).post('/api/circe/spells/chat').send({ messages: [{ role: 'user', text: 'Hi' }] })).status).toBe(401);
        expect((await execute({ kind: 'create_task', task: { title: 'Mow', dueDate: null, priority: null, notes: null } })).status).toBe(401);
        expect(google.calls).toEqual([]);
        expect(fakeDb.calls).toEqual([]);
    });
});

// ─── What a card says ────────────────────────────────────────────────────────

describe('the cards', () => {
    const context: CastContext = {
        familyId: FAMILY,
        read: readOnly(async (sql) => ({ rows: fakeDb.tables[/FROM (\w+)/.exec(sql)![1]] ?? [], rowCount: 0 }) as any),
        now: NOW,
        today: '2026-12-02',
    };
    const card = async (name: any, args: unknown): Promise<any> => buildProposal(name, args, context, CATEGORIES);

    it('mark what is already on the shopping list, and keep to the family\'s categories', async () => {
        const { proposal, note } = await card('propose_add_shopping_items', { items: [{ name: 'basmati rice' }, { name: 'Sponge', category: 'maison' }, { name: 'Cream', category: 'Dairy' }] });
        expect(proposal.items.map((item: any) => [item.alreadyOnList, item.category])).toEqual([[true, 'Alimentation'], [false, 'Maison'], [false, 'Alimentation']]);
        expect(note).toContain('basmati rice');
        expect(shoppingCategory(undefined, [])).toBe('Autre');
    });

    it('take the pantry\'s own row, in its own unit', async () => {
        const { proposal } = await card('propose_update_pantry', {
            items: [{ action: 'use', name: 'chicken thighs', quantity: 0.5, unit: 'kg' }, { action: 'low', name: 'milk' }],
        });
        expect(proposal.items[0]).toMatchObject({ change: 'update', pantryItemId: CHICKEN, quantity: 300, unit: 'g', previousQuantity: 800, reason: 'used' });
        expect(proposal.items[1]).toMatchObject({ change: 'update', pantryItemId: MILK, quantity: 0.5, unit: 'L', previousQuantity: 2, reason: 'low' });
        expect(lowQuantity(6, null)).toBe(1);
    });

    it('offer the nearest names when an item is not in the pantry', async () => {
        const outcome = await card('propose_update_pantry', { items: [{ action: 'use_up', name: 'Saffron' }] });
        expect(outcome).toMatchObject({ ok: false, error: 'not_in_pantry' });
    });

    it('give an event an hour when no end was said, past midnight too', async () => {
        expect((await card('propose_create_calendar_event', { title: 'Dinner', start: '2026-12-05T19:00' })).proposal.event).toMatchObject({ start: '2026-12-05T19:00', end: '2026-12-05T20:00', allDay: false });
        expect((await card('propose_create_calendar_event', { title: 'Fireworks', start: '2026-12-31T23:30' })).proposal.event.end).toBe('2027-01-01T00:30');
        expect((await card('propose_create_calendar_event', { title: 'Holiday', start: '2026-12-25', all_day: true })).proposal.event).toMatchObject({ start: '2026-12-25T00:00', end: '2026-12-25T23:59', allDay: true });
    });

    it('find a to-do by its id or its title, and ask when it is not clear', async () => {
        expect((await card('propose_complete_task', { task_id: VET })).proposal.completion).toEqual({ taskId: VET, title: 'Book the vet', dueDate: null });
        expect((await card('propose_complete_task', { title: 'take out the bins' })).proposal.completion.taskId).toBe(BINS);
        expect(await card('propose_complete_task', { title: 'paint the fence' })).toMatchObject({ ok: false, error: 'no_task_matches' });
        expect(await card('propose_complete_task', { task_id: PROPOSAL })).toMatchObject({ ok: false, error: 'no_pending_task_with_this_id' });
    });

    it('carry a note in the person\'s words, on the Kiosk only when asked, reading nothing', async () => {
        const before = fakeDb.calls.length;
        const pinned = await card('propose_create_note', { content: '  Sam, the parcel is on the bench.  ', pin_to_kiosk: 'true' });
        expect(pinned.proposal).toMatchObject({ kind: 'create_note', note: { content: 'Sam, the parcel is on the bench.', pinToKiosk: true } });
        expect(pinned.proposal.id).toMatch(/^[0-9a-f-]{36}$/);
        expect((await card('propose_create_note', { content: 'Bins out tonight' })).proposal.note.pinToKiosk).toBe(false);
        expect(fakeDb.calls.length).toBe(before);
    });
});

describe('the family\'s notes, read by Circe', () => {
    const NOTE_A = '77777777-7777-4777-8777-777777777777';
    const NOTE_B = '88888888-8888-4888-8888-888888888888';
    const sent: Array<{ sql: string; params?: unknown[] }> = [];
    const notesContext = (rows: Array<Record<string, unknown>>, readers: Array<Record<string, unknown>> = []): CastContext => ({
        familyId: FAMILY,
        read: readOnly(async (sql, params) => {
            sent.push({ sql, params });
            return { rows: /family_post_seen/.test(sql) ? readers : rows, rowCount: 0 } as any;
        }),
        now: NOW,
        today: '2026-12-02',
    });

    beforeEach(() => { sent.length = 0; });

    it('say who wrote each one, how long ago, whether it is on the Kiosk and who saw it', async () => {
        const answer = await readNotes(notesContext([
            { id: NOTE_A, content: 'Sam, the parcel is on the bench.', has_photo: false, link_url: null, minutes_ago: '185', pinned_to_kiosk: true, author_name: 'Dave' },
            { id: NOTE_B, content: null, has_photo: true, link_url: null, minutes_ago: 3000, pinned_to_kiosk: false, author_name: 'Sam' },
        ], [{ post_id: NOTE_A, name: 'Sam' }]), {});
        expect(answer.notes).toEqual([
            { by: 'Dave', initial: 'D', written: '3 hours ago', on_kiosk: true, words: 'Sam, the parcel is on the bench.', seen_by: ['Sam'] },
            // compact() leaves out what is empty: nobody has seen Sam's photo yet.
            { by: 'Sam', initial: 'S', written: '2 days ago', photo: true },
        ]);
        expect(sent[0].params).toEqual([FAMILY]);
        expect(sent[0].sql).toContain('WHERE p.user_id = $1');
        expect(sent[1].params).toEqual([FAMILY, [NOTE_A, NOTE_B]]);
    });

    it('look for words and for pinned notes only when asked', async () => {
        const rows = [
            { id: NOTE_A, content: 'The PARCEL is here', has_photo: false, link_url: null, minutes_ago: 1, pinned_to_kiosk: true, author_name: 'Dave' },
            { id: NOTE_B, content: 'Bins out', has_photo: false, link_url: null, minutes_ago: 1, pinned_to_kiosk: true, author_name: 'Dave' },
        ];
        const found = await readNotes(notesContext(rows), { query: 'parcel', pinned_only: true });
        expect((found.notes as unknown[]).length).toBe(1);
        expect(sent[0].sql).toContain('AND p.pinned_to_kiosk');
        expect(await readNotes(notesContext([]), {})).toEqual({ notes: [], notes_note: 'The family has no shared notes yet. They live on the Posts page.' });
        expect((await readNotes(notesContext([]), { query: 'nothing' })).notes_note).toBe('No shared note matches.');
    });

    it('put an age in words', () => {
        expect([null, -5, Number.NaN, 0, 1.5, 12, 59, 60, 61, 125, 60 * 24, 60 * 49].map(agoText)).toEqual([
            null, null, null, 'just now', 'just now', '12 minutes ago', '59 minutes ago', 'an hour ago', 'an hour ago', '2 hours ago', 'yesterday', '2 days ago',
        ]);
    });
});

// ─── Cast: the only way to save ──────────────────────────────────────────────

describe('POST /execute', () => {
    const milk = { ref: 'p1', change: 'update', pantryItemId: MILK, name: 'Full Cream Milk', quantity: 0, unit: 'L', location: 'fridge', expiresOn: '2026-12-06', previousQuantity: 2 };
    const cream = { ref: 's1', name: 'Cream', quantity: 300, unit: 'ml', category: 'Alimentation', notes: null };
    const statements = () => fakeDb.calls.map((call) => call.text.trim().split(/\s+/).slice(0, 3).join(' '));

    it('saves the confirmed items in one transaction, then tells the other screens', async () => {
        const response = await execute({ kind: 'add_shopping_items', items: [cream, { ...cream, ref: 's2', name: 'Tomato paste' }] });
        expect(response.status).toBe(200);
        expect(response.body.data).toMatchObject({ kind: 'add_shopping_items', saved: 2, pendingApproval: false });
        const all = statements();
        expect(all.indexOf('BEGIN')).toBeLessThan(all.indexOf('INSERT INTO shopping_items'));
        expect(all.filter((sql) => sql === 'INSERT INTO shopping_items')).toHaveLength(2);
        expect(all[all.length - 1]).toBe('COMMIT');
        expect(sockets.sent).toEqual([{ familyId: FAMILY, message: { type: 'update', entity: 'shopping', action: 'created' } }]);
    });

    it('saves a card once, however many times it is sent', async () => {
        const action = { kind: 'add_shopping_items', items: [cream] };
        const id = crypto.randomUUID();
        const answers = await Promise.all([execute(action, id), execute(action, id)]);
        answers.push(await execute(action, id));
        expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200]);
        expect(new Set(answers.map((answer) => answer.body.data.ids[0])).size).toBe(1);
        expect(statements().filter((sql) => sql === 'INSERT INTO shopping_items')).toHaveLength(1);
        expect(sockets.sent).toHaveLength(1);
    });

    it('rolls back, says nothing to the other screens and can be tried again when the database fails', async () => {
        const action = { kind: 'add_shopping_items', items: [cream] };
        const id = crypto.randomUUID();
        fakeDb.failOn = /INSERT INTO shopping_items/;
        expect((await execute(action, id)).status).toBe(500);
        expect(statements()).toContain('ROLLBACK');
        expect(statements()).not.toContain('COMMIT');
        expect(sockets.sent).toEqual([]);
        fakeDb.failOn = null;
        expect((await execute(action, id)).status).toBe(200);
    });

    it('refuses a pantry card when the stock changed since, without writing', async () => {
        fakeDb.tables.pantry_items[0].quantity = '1';
        const response = await execute({ kind: 'update_pantry', items: [milk] });
        expect(response.status).toBe(409);
        expect(response.body).toMatchObject({ error: 'cast_conflict', conflicts: [{ ref: 'p1', reason: 'pantry_item_changed' }] });
        expect(statements()).toContain('ROLLBACK');
        expect(fakeDb.calls.some((call) => /^\s*(?:UPDATE|INSERT)/i.test(call.text))).toBe(false);
        expect(sockets.sent).toEqual([]);

        fakeDb.tables.pantry_items = [];
        expect((await execute({ kind: 'update_pantry', items: [milk] })).body.conflicts).toEqual([{ ref: 'p1', reason: 'pantry_item_missing' }]);
    });

    it('updates the pantry row the card named', async () => {
        const response = await execute({ kind: 'update_pantry', items: [milk] });
        expect(response.status).toBe(200);
        const update = fakeDb.calls.find((call) => /^\s*UPDATE pantry_items/.test(call.text));
        expect(update?.params).toEqual([0, '2026-12-06', MILK, FAMILY]);
        expect(sockets.sent[0].message).toMatchObject({ entity: 'pantry', action: 'updated' });
    });

    it('signs events and to-dos with the initial of who cast them', async () => {
        await execute({ kind: 'create_calendar_event', event: { title: 'Dinner', start: '2026-12-05T19:00', end: '2026-12-05T20:00', allDay: false, location: null, notes: 'Bring wine' } });
        const event = fakeDb.calls.find((call) => /INSERT INTO appointments/.test(call.text));
        expect(event?.params?.slice(0, 6)).toEqual([FAMILY, 'Dinner', '2026-12-05T19:00', '2026-12-05T20:00', null, 'Bring wine\nCast by D']);
        await execute({ kind: 'create_task', task: { title: 'Mow', dueDate: '2026-12-05', priority: 'Haute', notes: null } });
        const task = fakeDb.calls.find((call) => /INSERT INTO tasks/.test(call.text));
        expect(task?.params).toEqual([FAMILY, 'Mow', 'Cast by D', '2026-12-05', 'Haute']);
        expect(sockets.sent.map((sent) => sent.message.entity)).toEqual(['appointments', 'tasks']);
    });

    it('leaves a note signed by whoever cast it, pinned when the card says so, seen by them, and tells the Kiosk', async () => {
        const response = await execute({ kind: 'create_note', note: { content: 'Sam, the parcel is on the bench.', pinToKiosk: true } });
        expect(response.status).toBe(200);
        expect(response.body.data).toMatchObject({ kind: 'create_note', saved: 1 });
        const note = fakeDb.calls.find((call) => /INSERT INTO family_posts/.test(call.text));
        expect(note?.params).toEqual([FAMILY, FAMILY, 'Sam, the parcel is on the bench.', true]);
        expect(note?.text).toMatch(/CASE WHEN \$4::boolean THEN now\(\) END/);
        const seen = fakeDb.calls.find((call) => /INSERT INTO family_post_seen/.test(call.text));
        expect(seen?.params).toEqual(['new-1', FAMILY]);
        const all = statements();
        expect(all.indexOf('INSERT INTO family_posts')).toBeGreaterThan(all.indexOf('BEGIN'));
        expect(all[all.length - 1]).toBe('COMMIT');
        expect(sockets.sent).toEqual([{ familyId: FAMILY, message: { type: 'update', entity: 'posts', action: 'created' } }]);

        await execute({ kind: 'create_note', note: { content: 'Bins out tonight', pinToKiosk: false } });
        const plain = fakeDb.calls.filter((call) => /INSERT INTO family_posts/.test(call.text))[1];
        expect(plain?.params?.[3]).toBe(false);
    });

    it('leaves a child\'s chore worth points for a parent to approve, and pays a parent\'s tick', async () => {
        const action = { kind: 'complete_task', completion: { taskId: VET, title: 'Book the vet' } };
        session.isParent = false;
        expect((await execute(action)).body.data.pendingApproval).toBe(true);
        expect(fakeDb.calls.some((call) => /INSERT INTO reward/.test(call.text))).toBe(false);
        session.isParent = true;
        expect((await execute(action)).body.data.pendingApproval).toBe(false);
        expect(fakeDb.calls.some((call) => /INSERT INTO reward/.test(call.text))).toBe(true);
    });

    it('says when a to-do is already done or gone', async () => {
        fakeDb.tables.tasks[0].is_completed = true;
        const done = await execute({ kind: 'complete_task', completion: { taskId: BINS, title: 'Take out the bins' } });
        expect([done.status, done.body.conflicts]).toEqual([409, [{ ref: null, reason: 'task_already_done' }]]);
        const gone = await execute({ kind: 'complete_task', completion: { taskId: PROPOSAL, title: 'Gone' } });
        expect([gone.status, gone.body.conflicts]).toEqual([409, [{ ref: null, reason: 'task_missing' }]]);
    });

    it('refuses a payload that does not hold, before touching the database', async () => {
        const response = await execute({ kind: 'add_shopping_items', items: [{ ...cream, name: '' }] });
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ error: 'invalid_request', issues: [{ path: 'action.items.0.name' }] });
        expect(fakeDb.calls).toEqual([]);
    });
});

// ─── HTTP 429 ────────────────────────────────────────────────────────────────

describe('when Google answers 429', () => {
    it('reads the models from the environment', () => {
        expect(spellAiConfig({})).toEqual({ model: 'gemini-4-hydrogen', modelSource: 'default', fallbackModel: 'gemini-3.8-flash', thinkingLevel: 'LOW', searchGrounding: false });
        expect(spellAiConfig({ GEMINI_SPELL_FALLBACK_MODEL: '' }).fallbackModel).toBeNull();
        expect(spellAiConfig({ GEMINI_SPELL_MODEL: 'same', GEMINI_SPELL_FALLBACK_MODEL: 'same' }).fallbackModel).toBeNull();
        expect(spellAiConfig({ GEMINI_ENABLE_SEARCH_GROUNDING: 'false' }).searchGrounding).toBe(false);
    });

    it('answers with the fallback model', async () => {
        google.replies.push(tooMany(), says({ text: 'Here I am.' }));
        const answer = await ask('Hello');
        expect(answer).toMatchObject({ reply: 'Here I am.', model: 'gemini-3.8-flash', fallbackUsed: true });
        expect(google.calls.map((call) => /models\/([^:]+)/.exec(call.url)![1])).toEqual(['gemini-4-hydrogen', 'gemini-3.8-flash']);
        expect(google.calls[1].body.generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'LOW' } });
    });

    it('starts the turn again on the fallback, with nothing of the first model and no double cards', async () => {
        const proposal = calls('propose_create_task', { title: 'Mow' });
        google.replies.push(says(proposal), tooMany(), says({ text: 'Ready.' }, proposal));
        const answer = await ask('Add a to-do: mow');
        expect(answer.proposals).toHaveLength(1);
        expect(google.calls[2].body.contents).toEqual([{ role: 'user', parts: [{ text: 'Add a to-do: mow' }] }]);
        expect(writes()).toEqual([]);
    });

    it('says so when there is no fallback, or when it is limited too', async () => {
        process.env.GEMINI_SPELL_FALLBACK_MODEL = '';
        google.replies.push(tooMany([{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '21.4s' }]));
        await expect(ask('Hello')).rejects.toBeInstanceOf(AiRateLimitError);
        expect(google.calls).toHaveLength(1);

        process.env.GEMINI_SPELL_FALLBACK_MODEL = 'gemini-3.8-flash';
        google.replies.push(tooMany(), tooMany([
            { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] },
            { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '21.4s' },
        ]));
        const response = await request(app).post('/api/circe/spells/chat').send({ messages: [{ role: 'user', text: 'Hello' }] });
        expect(response.status).toBe(429);
        expect(response.body).toEqual({
            success: false, error: 'AI_RATE_LIMITED', daily: true, retryAfterSeconds: 22,
            detail: 'HTTP 429 RESOURCE_EXHAUSTED · gemini-3.8-flash · Quota exceeded', reference: expect.stringMatching(/^[0-9a-f]{8}$/),
        });
    });

    it('does not use the fallback for any other failure', async () => {
        google.replies.push(json({ error: { code: 500, status: 'INTERNAL', message: 'Oops' } }, 500));
        const response = await request(app).post('/api/circe/spells/chat').send({ messages: [{ role: 'user', text: 'Hello' }] });
        expect([response.status, response.body.error]).toEqual([502, 'AI_OVERLOADED']);
        expect(google.calls).toHaveLength(1);
    });

    it('says when there is no Gemini key at all', async () => {
        delete process.env.GEMINI_API_KEY;
        const response = await request(app).post('/api/circe/spells/chat').send({ messages: [{ role: 'user', text: 'Hello' }] });
        expect([response.status, response.body.error]).toEqual([400, 'SPELL_AI_NOT_CONFIGURED']);
    });
});

// ─── Which model ─────────────────────────────────────────────────────────────

describe('the model Cast a Spell asks', () => {
    const askedModels = () => google.calls.map((call) => /models\/([^:]+)/.exec(call.url)![1]);
    const readsSettings = () => fakeDb.calls.some((call) => /FROM ai_settings/.test(call.text));

    it('is GEMINI_SPELL_MODEL, else the Assistant model saved in Settings, else Circe\'s default', () => {
        expect(spellAiConfig({}, 'gemini-3.8-flash')).toMatchObject({ model: 'gemini-3.8-flash', modelSource: 'assistant', fallbackModel: null });
        expect(spellAiConfig({ GEMINI_SPELL_MODEL: 'gemini-env' }, 'gemini-3.8-flash')).toMatchObject({ model: 'gemini-env', modelSource: 'env' });
        expect(spellAiConfig({}, '   ')).toMatchObject({ model: 'gemini-4-hydrogen', modelSource: 'default' });
        expect(spellAiConfig({ GEMINI_SPELL_MODEL: '  ' }, null)).toMatchObject({ model: 'gemini-4-hydrogen', modelSource: 'default' });
    });

    it('asks Google for the Assistant model saved in Settings', async () => {
        fakeDb.tables.ai_settings = [{ model: 'gemini-saved-model' }];
        google.replies.push(says({ text: 'Hello.' }));
        const answer = await ask('Hello');
        expect(answer.model).toBe('gemini-saved-model');
        expect(askedModels()).toEqual(['gemini-saved-model']);
        const lookup = fakeDb.calls.find((call) => /FROM ai_settings/.test(call.text));
        expect(lookup?.text).toMatch(/provider = 'gemini' AND enabled = true/);
        expect(lookup?.params).toEqual([FAMILY]);
    });

    it('lets GEMINI_SPELL_MODEL in .env override it, without reading Settings', async () => {
        process.env.GEMINI_SPELL_MODEL = 'gemini-from-env';
        fakeDb.tables.ai_settings = [{ model: 'gemini-saved-model' }];
        google.replies.push(says({ text: 'Hello.' }));
        const answer = await ask('Hello');
        expect(answer.model).toBe('gemini-from-env');
        expect(askedModels()).toEqual(['gemini-from-env']);
        expect(readsSettings()).toBe(false);
    });

    it('keeps Circe\'s default when nothing is saved', async () => {
        google.replies.push(says({ text: 'Hello.' }));
        expect((await ask('Hello')).model).toBe('gemini-4-hydrogen');
        expect(askedModels()).toEqual(['gemini-4-hydrogen']);
    });
});

// ─── Slow models: thinking level, per-request limit, fallback, the log ───────

describe('a slow or unavailable main model', () => {
    const askedModels = () => google.calls.map((call) => /models\/([^:]+)/.exec(call.url)![1]);
    const hangs = () => () => { throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' }); };
    const chatOver = () => request(app).post('/api/circe/spells/chat').send({ messages: [{ role: 'user', text: 'Hello' }] });

    it('thinks LOW by default, MEDIUM when GEMINI_SPELL_THINKING_LEVEL says so, and never MINIMAL or HIGH', async () => {
        expect(spellThinkingLevel({})).toBe('LOW');
        expect(spellThinkingLevel({ GEMINI_SPELL_THINKING_LEVEL: 'medium' })).toBe('MEDIUM');
        expect(spellThinkingLevel({ GEMINI_SPELL_THINKING_LEVEL: ' LOW ' })).toBe('LOW');
        for (const refused of ['MINIMAL', 'HIGH', 'thinking_budget', '']) expect(spellThinkingLevel({ GEMINI_SPELL_THINKING_LEVEL: refused })).toBe('LOW');

        process.env.GEMINI_SPELL_THINKING_LEVEL = 'MEDIUM';
        google.replies.push(says(calls('get_shopping_list')), says({ text: 'Done.' }));
        await ask('What is on the list?');
        expect(google.calls.map((call) => call.body.generationConfig)).toEqual([
            { thinkingConfig: { thinkingLevel: 'MEDIUM' } },
            { thinkingConfig: { thinkingLevel: 'MEDIUM' } },
        ]);
    });

    it('gives each request at most 28 s, and the whole turn 90 s', async () => {
        expect(STEP_TIMEOUT_MS).toBeGreaterThanOrEqual(25_000);
        expect(STEP_TIMEOUT_MS).toBeLessThanOrEqual(30_000);
        expect(TURN_TIMEOUT_MS).toBe(90_000);
        google.replies.push(says(calls('get_shopping_list')), says({ text: 'Done.' }));
        await ask('What is on the list?');
        for (const call of google.calls) {
            expect(call.timeoutMs).toBeGreaterThan(0);
            expect(call.timeoutMs).toBeLessThanOrEqual(STEP_TIMEOUT_MS);
        }
    });

    it('starts again on gemini-3.8-flash when the main model does not answer in time', async () => {
        const warn = vi.spyOn(logger, 'warn');
        google.replies.push(hangs(), says({ text: 'Here I am.' }));
        const answer = await ask('Hello');
        expect(answer).toMatchObject({ reply: 'Here I am.', model: 'gemini-3.8-flash', fallbackUsed: true });
        expect(askedModels()).toEqual(['gemini-4-hydrogen', 'gemini-3.8-flash']);
        expect(google.calls[1].body.generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'LOW' } });
        expect(google.calls[1].body.contents).toEqual([{ role: 'user', parts: [{ text: 'Hello' }] }]);
        expect(warn).toHaveBeenCalledWith('cast_spell.fallback', expect.objectContaining({
            model: 'gemini-4-hydrogen', fallback: 'gemini-3.8-flash', reason: 'timeout', thinkingLevel: 'LOW', step: 'primary_turn', request: 1,
        }));
        warn.mockRestore();
    });

    it.each([503, 504])('starts again on the fallback when Google answers %i', async (status) => {
        google.replies.push(json({ error: { code: status, status: 'UNAVAILABLE', message: 'The model is overloaded.' } }, status), says({ text: 'Fallback.' }));
        const answer = await ask('Hello');
        expect(answer).toMatchObject({ reply: 'Fallback.', model: 'gemini-3.8-flash', fallbackUsed: true });
    });

    it('fails over half way through a turn, after a tool has run', async () => {
        google.replies.push(says(calls('get_shopping_list')), hangs(), says({ text: 'From the fallback.' }));
        const answer = await ask('What is on the list?');
        expect(answer).toMatchObject({ reply: 'From the fallback.', fallbackUsed: true });
        expect(askedModels()).toEqual(['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-3.8-flash']);
        expect(writes()).toEqual([]);
    });

    it('answers 504 AI_TIMEOUT in English when the fallback is slow too, and logs the model, thinking level and step', async () => {
        const warn = vi.spyOn(logger, 'warn');
        google.replies.push(hangs(), hangs());
        const response = await chatOver();
        expect(response.status).toBe(504);
        expect(response.body).toMatchObject({ success: false, error: 'AI_TIMEOUT', reference: expect.stringMatching(/^[0-9a-f]{8}$/) });
        expect(response.body.detail).toMatch(/gemini-3\.8-flash · The AI provider did not answer within 28 s/);
        expect(response.body.detail).not.toMatch(/fournisseur|répondu/);
        expect(warn).toHaveBeenCalledWith('cast_spell.chat_failed', expect.objectContaining({
            reference: response.body.reference,
            code: 'AI_TIMEOUT',
            model: 'gemini-3.8-flash',
            thinkingLevel: 'LOW',
            step: 'fallback_turn',
            request: 1,
            fallbackReason: 'timeout',
            timeoutMs: 28_000,
        }));
        warn.mockRestore();
    });

    it('logs the main model and its step when no fallback is set', async () => {
        process.env.GEMINI_SPELL_FALLBACK_MODEL = '';
        process.env.GEMINI_SPELL_THINKING_LEVEL = 'MEDIUM';
        const warn = vi.spyOn(logger, 'warn');
        google.replies.push(says(calls('get_shopping_list')), hangs());
        const response = await chatOver();
        expect([response.status, response.body.error]).toEqual([504, 'AI_TIMEOUT']);
        expect(google.calls).toHaveLength(2);
        expect(warn).toHaveBeenCalledWith('cast_spell.chat_failed', expect.objectContaining({
            code: 'AI_TIMEOUT', model: 'gemini-4-hydrogen', thinkingLevel: 'MEDIUM', step: 'primary_turn', request: 2,
        }));
        warn.mockRestore();
    });

    it('logs a refused request with the model and step, and keeps it off the fallback', async () => {
        const warn = vi.spyOn(logger, 'warn');
        google.replies.push(json({ error: { code: 400, status: 'INVALID_ARGUMENT', message: 'Bad field' } }, 400));
        const response = await chatOver();
        expect([response.status, response.body.error]).toEqual([502, 'AI_REQUEST_REFUSED']);
        expect(google.calls).toHaveLength(1);
        expect(warn).toHaveBeenCalledWith('cast_spell.chat_failed', expect.objectContaining({
            httpStatus: 400, model: 'gemini-4-hydrogen', thinkingLevel: 'LOW', step: 'primary_turn', request: 1,
        }));
        warn.mockRestore();
    });

    it('tells the main model\'s failures it can and cannot fall back from apart', () => {
        expect(fallbackReasonOf(new AiRateLimitError('429'))).toBe('rate_limited');
        expect(fallbackReasonOf(new AiTimeoutError(28_000))).toBe('timeout');
        const upstream = (httpStatus: number) => ({ httpStatus, status: '', reason: '', model: 'gemini-4-hydrogen' });
        expect(fallbackReasonOf(new AiError('AI_PROVIDER_ERROR', 'x', upstream(503)))).toBe('unavailable');
        expect(fallbackReasonOf(new AiError('AI_PROVIDER_ERROR', 'x', upstream(504)))).toBe('unavailable');
        expect(fallbackReasonOf(new AiError('AI_PROVIDER_ERROR', 'x', upstream(500)))).toBeNull();
        expect(fallbackReasonOf(new AiError('AI_UNAUTHORIZED', 'x', upstream(400)))).toBeNull();
        expect(fallbackReasonOf(new Error('database'))).toBeNull();
    });
});

describe('Gemini 4 outside Cast a Spell', () => {
    it('always gets an explicit thinking level, other models keep theirs', () => {
        expect(isGemini4Model('gemini-4-hydrogen')).toBe(true);
        expect(isGemini4Model('models/gemini-4')).toBe(true);
        expect(isGemini4Model('gemini-3.8-flash')).toBe(false);
        expect(isGemini4Model('gemini-40-x')).toBe(false);
        const base = { responseMimeType: 'application/json' };
        expect(geminiGenerationConfig('gemini-4-hydrogen', base)).toEqual({ ...base, thinkingConfig: { thinkingLevel: 'LOW' } });
        expect(geminiGenerationConfig('gemini-3.5-flash-lite', base)).toEqual(base);
    });
});