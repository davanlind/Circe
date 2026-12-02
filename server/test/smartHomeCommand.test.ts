import type { AddressInfo } from 'node:net';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocketServer } from 'ws';

// From the app's request to Home Assistant's socket, over a real WebSocket on
// this machine. Only the database and the sign-in are stood in for.

const FAMILY = '11111111-1111-4111-8111-111111111111';
const db = vi.hoisted(() => ({ integration: null as null | Record<string, string>, chosen: [] as string[] }));

vi.mock('../src/db', () => ({
    query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes('FROM integrations')) return { rows: db.integration ? [db.integration] : [] };
        if (sql.includes('SELECT 1 FROM smart_home_entities')) return { rows: db.chosen.includes(String(params[1])) ? [{}] : [] };
        if (sql.includes('FROM smart_home_entities')) {
            return { rows: db.chosen.map((entity_id, display_order) => ({ entity_id, display_order, label: null, room: 'Lounge', pin_to_kiosk: false })) };
        }
        return { rows: [] };
    },
    withTransaction: async () => { throw new Error('not here'); },
    default: {},
}));
vi.mock('../src/middleware/auth', () => {
    const through = (req: { userId?: string; actualUserId?: string }, _res: unknown, next: () => void) => {
        req.userId = FAMILY;
        req.actualUserId = FAMILY;
        next();
    };
    return { authMiddleware: through, requireParent: through };
});

const { encryptCredentials } = await import('../src/utils/crypto');
const { default: smartHomeRoutes } = await import('../src/routes/smartHome');
const { startSmartHome, statusOf, stopSmartHome } = await import('../src/services/smartHome/hubs');

const app = express().use(express.json()).use('/api/smart-home', smartHomeRoutes);
const command = (body: object) => request(app).post('/api/smart-home/command').send(body);

let homeAssistant: WebSocketServer;
let calls: Array<Record<string, any>>;
let signedIn: string[];

beforeAll(async () => {
    homeAssistant = new WebSocketServer({ port: 0, host: '127.0.0.1', path: '/api/websocket' });
    await new Promise((resolve) => homeAssistant.once('listening', resolve));
    signedIn = [];
    homeAssistant.on('connection', (socket) => {
        const say = (message: unknown) => socket.send(JSON.stringify(message));
        say({ type: 'auth_required' });
        socket.on('message', (data) => {
            const message = JSON.parse(data.toString());
            if (message.type === 'auth') {
                signedIn.push(message.access_token);
                say({ type: 'auth_ok' });
                return;
            }
            if (message.type === 'call_service') calls.push(message);
            const result = message.type === 'get_states'
                ? [
                    { entity_id: 'light.lounge', state: 'off', attributes: { supported_color_modes: ['brightness'] } },
                    { entity_id: 'lock.front_door', state: 'locked', attributes: {} },
                    { entity_id: 'climate.lounge', state: 'heat', attributes: { temperature: 20, min_temp: 16, max_temp: 30 } },
                ]
                : null;
            say({ id: message.id, type: 'result', success: true, result });
        });
    });
    db.chosen = ['light.lounge', 'lock.front_door', 'climate.lounge'];
    db.integration = {
        family_id: FAMILY,
        base_url: `http://127.0.0.1:${(homeAssistant.address() as AddressInfo).port}/`,
        encrypted_credentials: encryptCredentials({ token: 'long-lived-test-token' }),
    };
    startSmartHome();
    await vi.waitFor(() => expect(statusOf(FAMILY).connection).toBe('online'), { timeout: 5000 });
});
afterAll(async () => {
    stopSmartHome();
    homeAssistant.clients.forEach((client) => client.terminate());
    await new Promise((resolve) => homeAssistant.close(resolve));
});
beforeEach(() => {
    calls = [];
});

describe('GET /api/smart-home', () => {
    it('answers with the live states, and never with the link to Home Assistant', async () => {
        const answer = await request(app).get('/api/smart-home');
        expect(answer.status).toBe(200);
        expect(answer.body.data.status.connection).toBe('online');
        expect(answer.body.data.entities[0]).toMatchObject({ entityId: 'light.lounge', room: 'Lounge', state: { state: 'off', light: { dimmable: true } } });
        expect(signedIn).toEqual(['long-lived-test-token']);
        expect(answer.text).not.toContain('long-lived-test-token');
        expect(answer.text).not.toContain('127.0.0.1');
    });
});

describe('POST /api/smart-home/command', () => {
    it('reaches the device', async () => {
        const answer = await command({ entityId: 'light.lounge', action: 'turn_on', brightnessPct: 60 });
        expect(answer.status).toBe(200);
        expect(calls).toEqual([expect.objectContaining({ domain: 'light', service: 'turn_on', service_data: { brightness_pct: 60 }, target: { entity_id: 'light.lounge' } })]);
    });

    it('moves a lock only once confirmed', async () => {
        for (const body of [{}, { confirmed: false }]) {
            for (const action of ['lock', 'unlock']) {
                const answer = await command({ entityId: 'lock.front_door', action, ...body });
                expect(answer.status).toBe(428);
                expect(answer.body.error).toBe('confirmation_required');
            }
        }
        expect(calls).toEqual([]);
        expect((await command({ entityId: 'lock.front_door', action: 'unlock', confirmed: true })).status).toBe(200);
        expect(calls).toEqual([expect.objectContaining({ domain: 'lock', service: 'unlock' })]);
    });

    it('refuses what the household did not choose, and what makes no sense', async () => {
        expect((await command({ entityId: 'light.bedroom', action: 'turn_on' })).body.error).toBe('not_selected');
        expect((await command({ entityId: 'light.lounge', action: 'toggle' })).body.error).toBe('unsupported_action');
        expect((await command({ entityId: 'climate.lounge', action: 'set_temperature', temperature: 45 })).body.error).toBe('temperature_out_of_range');
        expect((await command({ entityId: 'light.lounge', action: 'turn_on', brightnessPct: 400 })).body).toMatchObject({ error: 'invalid_request', issues: [{ path: 'brightnessPct' }] });
        expect(calls).toEqual([]);
    });
});
