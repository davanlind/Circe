import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SmartHomeCommand, SmartHomePush } from '@openfamily/shared';
import { FamilyHub } from '../src/services/smartHome/familyHub';
import {
    CALL_TIMEOUT_MS,
    HANDSHAKE_TIMEOUT_MS,
    haWebSocketUrl,
    PING_EVERY_MS,
    PONG_TIMEOUT_MS,
    RETRY_MAX_MS,
    retryDelay,
    type HaSocketLike,
} from '../src/services/smartHome/haSocket';
import { domainOf, isSupported, lacksConfirmation, mapState, serviceCallFor, temperatureUnitOf } from '../src/services/smartHome/mapper';
import { CommandSchema, EntityUpdateSchema, OrderSchema } from '../src/services/smartHome/schemas';

// Circe Smart Home without a house or a database: Home Assistant is a socket
// answered here, and time is the test's.

const CHANGED = '2026-12-02T09:15:00.000000+00:00';
const raw = (entity_id: string, state: string, attributes: Record<string, unknown> = {}) =>
    ({ entity_id, state, attributes, last_changed: CHANGED, last_updated: CHANGED });

describe('reading Home Assistant states', () => {
    it('shows the supported domains and ignores the rest', () => {
        expect(domainOf('light.hallway')).toBe('light');
        expect(domainOf('binary_sensor.front_door')).toBe('binary_sensor');
        for (const id of ['sensor.power', 'light', 'light.', 'light.Hall', 'light.hall/../x', 'lock.a.b', '', null, 7]) {
            expect(domainOf(id)).toBeNull();
        }
        expect(mapState(raw('sensor.power', '12'))).toBeNull();
        expect(mapState({ entity_id: 'light.hallway' })).toBeNull();
        expect(mapState(null)).toBeNull();
    });

    it('turns brightness 0-255 into a percentage, for dimmable lights that are on', () => {
        const dimmable = { supported_color_modes: ['color_temp'], friendly_name: 'Lounge lamp' };
        expect(mapState(raw('light.lounge', 'on', { ...dimmable, brightness: 128 }))).toMatchObject({
            domain: 'light', state: 'on', available: true, name: 'Lounge lamp',
            light: { dimmable: true, brightnessPct: 50 }, climate: null, changedAt: '2026-12-02T09:15:00.000Z',
        });
        // Barely on is still on.
        expect(mapState(raw('light.lounge', 'on', { ...dimmable, brightness: 1 }))?.light?.brightnessPct).toBe(1);
        expect(mapState(raw('light.lounge', 'on', { ...dimmable, brightness: 255 }))?.light?.brightnessPct).toBe(100);
        expect(mapState(raw('light.lounge', 'off', { ...dimmable, brightness: null }))?.light).toEqual({ dimmable: true, brightnessPct: null });
        expect(mapState(raw('light.porch', 'on', { supported_color_modes: ['onoff'] }))?.light).toEqual({ dimmable: false, brightnessPct: null });
        // Before colour modes existed.
        expect(mapState(raw('light.old', 'off', { supported_features: 41 }))?.light?.dimmable).toBe(true);
    });

    it('keeps an unavailable device, names the nameless and reads sensors', () => {
        expect(mapState(raw('lock.front_door', 'unavailable'))).toMatchObject({ available: false, name: 'Front door', state: 'unavailable' });
        expect(mapState(raw('binary_sensor.hall', 'on', { device_class: 'motion' }))).toMatchObject({ deviceClass: 'motion', light: null });
    });

    it('reads a thermostat in the unit Home Assistant works in', () => {
        expect(temperatureUnitOf({ unit_system: { temperature: '°F' } })).toBe('fahrenheit');
        expect(temperatureUnitOf(null)).toBe('celsius');
        const attributes = { current_temperature: 21.4, temperature: 22, min_temp: 16, max_temp: 30, target_temp_step: 0.5, hvac_action: 'cooling' };
        expect(mapState(raw('climate.lounge', 'cool', attributes))?.climate).toEqual({
            unit: 'celsius', current: 21.4, target: 22, low: null, high: null, min: 16, max: 30, step: 0.5, action: 'cooling',
        });
        expect(mapState(raw('climate.lounge', 'off', {}), 'fahrenheit')?.climate).toMatchObject({ unit: 'fahrenheit', target: null, min: 45, max: 95, step: 1 });
    });
});

describe('turning commands into Home Assistant services', () => {
    const cases: Array<[SmartHomeCommand, string, string, Record<string, unknown>]> = [
        [{ entityId: 'light.lounge', action: 'turn_on' }, 'light', 'turn_on', {}],
        [{ entityId: 'light.lounge', action: 'turn_on', brightnessPct: 35 }, 'light', 'turn_on', { brightness_pct: 35 }],
        [{ entityId: 'light.lounge', action: 'turn_off' }, 'light', 'turn_off', {}],
        [{ entityId: 'switch.kettle', action: 'toggle' }, 'switch', 'toggle', {}],
        [{ entityId: 'scene.movie_night', action: 'activate' }, 'scene', 'turn_on', {}],
        [{ entityId: 'script.goodnight', action: 'activate' }, 'script', 'turn_on', {}],
        [{ entityId: 'climate.lounge', action: 'set_temperature', temperature: 21.5 }, 'climate', 'set_temperature', { temperature: 21.5 }],
        [{ entityId: 'lock.front_door', action: 'lock', confirmed: true }, 'lock', 'lock', {}],
        [{ entityId: 'lock.front_door', action: 'unlock', confirmed: true }, 'lock', 'unlock', {}],
    ];
    it.each(cases)('%o', (command, domain, service, service_data) => {
        expect(serviceCallFor(command)).toEqual({ domain, service, service_data, target: { entity_id: command.entityId } });
        expect(CommandSchema.safeParse(command).success).toBe(true);
    });

    it('refuses what a domain does not do', () => {
        for (const command of [
            { entityId: 'switch.kettle', action: 'turn_on' },
            { entityId: 'lock.front_door', action: 'toggle' },
            { entityId: 'binary_sensor.hall', action: 'toggle' },
            { entityId: 'camera.porch', action: 'turn_on' },
            { entityId: 'light.lounge', action: 'unlock', confirmed: true },
        ] as SmartHomeCommand[]) {
            expect(isSupported(command)).toBe(false);
            expect(() => serviceCallFor(command)).toThrow(/Unsupported/);
        }
    });

    it('checks what the app sends', () => {
        const refused = [
            { entityId: 'light.lounge', action: 'turn_on', brightnessPct: 0 },
            { entityId: 'light.lounge', action: 'turn_on', brightnessPct: 101 },
            { entityId: 'light.lounge', action: 'turn_on', service: 'homeassistant.restart' },
            { entityId: 'sensor.power', action: 'toggle' },
            { entityId: ['light.a', 'light.b'], action: 'turn_off' },
            { entityId: 'climate.lounge', action: 'set_temperature' },
            { entityId: 'climate.lounge', action: 'set_temperature', temperature: '21' },
            { entityId: 'lock.front_door', action: 'unlock', confirmed: 'true' },
            { entityId: 'lock.front_door', action: 'open' },
        ];
        for (const body of refused) expect(CommandSchema.safeParse(body).success).toBe(false);
        expect(EntityUpdateSchema.parse({ label: '  Front door ', room: '  ' })).toEqual({ label: 'Front door', room: null });
        expect(EntityUpdateSchema.safeParse({ pinToKiosk: 'yes' }).success).toBe(false);
        expect(OrderSchema.safeParse({ entityIds: ['light.a', 'light.a'] }).success).toBe(false);
    });
});

describe('the lock guard', () => {
    it.each(['lock', 'unlock'] as const)('%s needs a confirmation that is exactly true', (action) => {
        const command = { entityId: 'lock.front_door', action };
        for (const confirmed of [undefined, false, 'true', 1, null]) {
            const unsure = { ...command, confirmed } as unknown as SmartHomeCommand;
            expect(lacksConfirmation(unsure)).toBe(true);
            expect(() => serviceCallFor(unsure)).toThrow(/confirmed/);
        }
        expect(lacksConfirmation({ ...command, confirmed: true })).toBe(false);
    });

    it('asks nothing of anything else', () => {
        expect(lacksConfirmation({ entityId: 'light.lounge', action: 'turn_off' })).toBe(false);
        expect(lacksConfirmation({ entityId: 'scene.movie_night', action: 'activate' })).toBe(false);
    });
});

describe('reaching Home Assistant', () => {
    it('finds the WebSocket address', () => {
        expect(haWebSocketUrl('http://homeassistant.local:8123')).toBe('ws://homeassistant.local:8123/api/websocket');
        expect(haWebSocketUrl('https://home.example.org/')).toBe('wss://home.example.org/api/websocket');
        expect(haWebSocketUrl('HTTPS://example.org/ha')).toBe('wss://example.org/ha/api/websocket');
    });

    it('waits longer each time, up to a minute', () => {
        const longest = [0, 1, 2, 3, 4, 5, 6, 7, 500].map((attempt) => retryDelay(attempt, () => 1));
        expect(longest).toEqual([1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000, 60_000]);
        expect(retryDelay(0, () => 0)).toBe(750);
        expect(retryDelay(500, () => 0)).toBe(RETRY_MAX_MS * 0.75);
    });
});

// ─── The connection itself ───────────────────────────────────────────────────

/** A connection as Home Assistant sees it. */
class FakeHomeAssistant implements HaSocketLike {
    readonly sent: Array<Record<string, any>> = [];
    terminated = false;
    private readonly listeners: Record<string, Array<(value?: any) => void>> = {};

    constructor(readonly url: string) {}

    on(event: string, listener: (value?: any) => void) {
        (this.listeners[event] ??= []).push(listener);
    }
    send(data: string) {
        this.sent.push(JSON.parse(data));
    }
    terminate() {
        this.terminated = true;
        this.emit('close');
    }
    emit(event: string, value?: unknown) {
        for (const listener of this.listeners[event] ?? []) listener(value);
    }
    say(message: unknown) {
        this.emit('message', JSON.stringify(message));
    }
    last(type: string) {
        return this.sent.filter((message) => message.type === type).at(-1);
    }
    answer(type: string, result: unknown = null) {
        this.say({ id: this.last(type)!.id, type: 'result', success: true, result });
    }
    changed(entity_id: string, new_state: unknown) {
        this.say({ id: this.last('subscribe_events')!.id, type: 'event', event: { event_type: 'state_changed', data: { entity_id, old_state: null, new_state } } });
    }
    /** The whole welcome, up to the states. */
    welcome(states: unknown[]) {
        this.say({ type: 'auth_required', ha_version: '2026.11.0' });
        this.say({ type: 'auth_ok' });
        this.answer('get_config', { unit_system: { temperature: '°C' } });
        this.answer('subscribe_events');
        this.answer('get_states', states);
    }
}

const PORCH_OFF = raw('light.porch', 'off', { supported_color_modes: ['brightness'], friendly_name: 'Porch' });
const PORCH_ON = raw('light.porch', 'on', { supported_color_modes: ['brightness'], friendly_name: 'Porch', brightness: 255 });

describe('the live connection', () => {
    let connections: FakeHomeAssistant[];
    let pushed: SmartHomePush[];
    let resyncs: number;
    let link: { baseUrl: string; token: string } | null;
    let hub: FamilyHub;

    const now = () => connections.at(-1)!;
    /** Lets loadLink's promise settle without moving the clock. */
    const settle = () => vi.advanceTimersByTimeAsync(0);
    const states = () => pushed.filter((message) => message.event === 'state');

    beforeEach(async () => {
        vi.useFakeTimers();
        connections = [];
        pushed = [];
        resyncs = 0;
        link = { baseUrl: 'http://homeassistant.test:8123', token: 'test-token' };
        hub = new FamilyHub({
            loadLink: async () => link,
            open: (url) => {
                const connection = new FakeHomeAssistant(url);
                connections.push(connection);
                return connection;
            },
            random: () => 1,
            push: (message) => pushed.push(message),
            resync: () => { resyncs += 1; },
        });
        hub.select(['light.porch', 'lock.front_door']);
        hub.start();
        await settle();
    });
    afterEach(() => {
        hub.stop();
        vi.useRealTimers();
    });

    it('signs in, subscribes, then reads every state', () => {
        expect(hub.status.connection).toBe('connecting');
        expect(now().url).toBe('ws://homeassistant.test:8123/api/websocket');
        expect(now().sent).toEqual([]);
        now().say({ type: 'auth_required' });
        expect(now().sent).toEqual([{ type: 'auth', access_token: 'test-token' }]);
        now().say({ type: 'auth_ok' });
        now().answer('get_config', {});
        expect(now().sent.slice(1).map(({ type, event_type }) => [type, event_type])).toEqual([
            ['get_config', undefined], ['subscribe_events', 'state_changed'], ['get_states', undefined],
        ]);
        const ids = now().sent.slice(1).map(({ id }) => id);
        expect(ids).toEqual([...ids].sort((a, b) => a - b));
        now().answer('subscribe_events');
        expect(hub.status.connection).toBe('connecting');
        now().answer('get_states', [PORCH_OFF, raw('sensor.power', '4')]);
        expect(hub.status.connection).toBe('online');
        expect(resyncs).toBe(1);
        expect(hub.allStates().map((state) => state.entityId)).toEqual(['light.porch']);
        // The token stays between the server and Home Assistant.
        expect(JSON.stringify([pushed, hub.allStates(), hub.status])).not.toContain('test-token');
    });

    it('pushes changes to the chosen entities, and only what shows', () => {
        now().welcome([PORCH_OFF, raw('switch.kettle', 'off')]);
        now().changed('light.porch', PORCH_ON);
        expect(states()).toEqual([{ type: 'smart-home', event: 'state', state: expect.objectContaining({ entityId: 'light.porch', state: 'on', light: { dimmable: true, brightnessPct: 100 } }) }]);
        // The same again with an attribute Circe does not show.
        now().changed('light.porch', { ...PORCH_ON, attributes: { ...PORCH_ON.attributes, power: 9 } });
        // Not chosen: kept for the picker, not pushed.
        now().changed('switch.kettle', raw('switch.kettle', 'on'));
        expect(states()).toHaveLength(1);
        expect(hub.state('switch.kettle')?.state).toBe('on');
        now().changed('light.porch', null);
        expect(pushed.at(-1)).toEqual({ type: 'smart-home', event: 'removed', entityId: 'light.porch' });
        expect(hub.state('light.porch')).toBeNull();
    });

    it('comes back by itself after Home Assistant restarts, subscribed and up to date', async () => {
        now().welcome([PORCH_OFF]);
        now().emit('close');
        expect(hub.status).toMatchObject({ connection: 'offline', retryAt: expect.any(String) });
        // The last states stay, marked old by the status.
        expect(hub.state('light.porch')?.state).toBe('off');

        await vi.advanceTimersByTimeAsync(999);
        expect(connections).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(connections).toHaveLength(2);
        // Still starting up: refused, then refused again, further apart.
        now().emit('error', new Error('connect ECONNREFUSED'));
        await vi.advanceTimersByTimeAsync(1999);
        expect(connections).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(1);
        expect(connections).toHaveLength(3);
        expect(hub.status.connection).toBe('offline');

        now().welcome([PORCH_ON]);
        expect(hub.status.connection).toBe('online');
        expect(resyncs).toBe(2);
        expect(hub.state('light.porch')?.state).toBe('on');
        now().changed('light.porch', PORCH_OFF);
        expect(hub.state('light.porch')?.state).toBe('off');
        // A late word from the first connection changes nothing.
        connections[0].changed('light.porch', PORCH_ON);
        expect(hub.state('light.porch')?.state).toBe('off');
    });

    it('never waits more than a minute, and starts over at a second once a heartbeat held', async () => {
        for (let attempt = 0; attempt < 12; attempt += 1) {
            const count = connections.length;
            now().emit('close');
            await vi.advanceTimersByTimeAsync(Math.min(1000 * 2 ** attempt, RETRY_MAX_MS) - 1);
            expect(connections).toHaveLength(count);
            await vi.advanceTimersByTimeAsync(1);
            expect(connections).toHaveLength(count + 1);
        }
        now().welcome([]);
        await vi.advanceTimersByTimeAsync(PING_EVERY_MS);
        now().say({ id: now().last('ping')!.id, type: 'pong' });
        const count = connections.length;
        now().emit('close');
        await vi.advanceTimersByTimeAsync(1000);
        expect(connections).toHaveLength(count + 1);
    });

    it('pings, and starts over when no pong comes', async () => {
        now().welcome([]);
        await vi.advanceTimersByTimeAsync(PING_EVERY_MS);
        expect(now().last('ping')).toEqual({ id: expect.any(Number), type: 'ping' });
        now().say({ id: now().last('ping')!.id, type: 'pong' });
        await vi.advanceTimersByTimeAsync(PONG_TIMEOUT_MS);
        expect(hub.status.connection).toBe('online');

        await vi.advanceTimersByTimeAsync(PING_EVERY_MS);
        expect(hub.status.connection).toBe('offline');
        expect(connections[0].terminated).toBe(true);
    });

    it('gives up on a welcome that never ends', async () => {
        now().say({ type: 'auth_required' });
        await vi.advanceTimersByTimeAsync(HANDSHAKE_TIMEOUT_MS);
        expect(connections[0].terminated).toBe(true);
        expect(hub.status.connection).toBe('offline');
    });

    it('does not hammer Home Assistant with a token it refused', async () => {
        now().say({ type: 'auth_required' });
        now().say({ type: 'auth_invalid', message: 'Invalid access token' });
        expect(hub.status.connection).toBe('auth_failed');
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        expect(connections).toHaveLength(1);
        hub.retryNow();
        await settle();
        expect(connections).toHaveLength(2);
        expect(hub.status.connection).toBe('connecting');
    });

    it('stops quietly when Home Assistant was disconnected in Circe', async () => {
        now().welcome([]);
        link = null;
        now().emit('close');
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        expect(connections).toHaveLength(1);
        expect(hub.status).toMatchObject({ connection: 'unconfigured', retryAt: null });
    });

    it('sends a service and waits for its answer', async () => {
        now().welcome([PORCH_OFF]);
        const done = hub.send({ entityId: 'light.porch', action: 'turn_on', brightnessPct: 40 });
        expect(now().last('call_service')).toEqual({
            id: expect.any(Number), type: 'call_service', domain: 'light', service: 'turn_on',
            service_data: { brightness_pct: 40 }, target: { entity_id: 'light.porch' },
        });
        now().answer('call_service', { context: {} });
        await expect(done).resolves.toBeUndefined();

        const refused = hub.send({ entityId: 'light.porch', action: 'turn_off' });
        now().say({ id: now().last('call_service')!.id, type: 'result', success: false, error: { code: 'home_assistant_error', message: 'Bulb not responding' } });
        await expect(refused).rejects.toMatchObject({ code: 'home_assistant_refused', message: 'Bulb not responding' });
    });

    it('says when nobody answered, and when nobody was there', async () => {
        const early = hub.send({ entityId: 'light.porch', action: 'turn_on' });
        await expect(early).rejects.toMatchObject({ code: 'home_assistant_offline' });

        now().welcome([PORCH_OFF]);
        const slow = expect(hub.send({ entityId: 'light.porch', action: 'turn_on' })).rejects.toMatchObject({ code: 'home_assistant_timeout' });
        await vi.advanceTimersByTimeAsync(CALL_TIMEOUT_MS);
        await slow;
        expect(hub.status.connection).toBe('online');

        const cut = expect(hub.send({ entityId: 'light.porch', action: 'turn_on' })).rejects.toMatchObject({ code: 'home_assistant_timeout' });
        now().emit('close');
        await cut;
    });

    it('sends nothing to a lock nobody confirmed', async () => {
        now().welcome([raw('lock.front_door', 'locked')]);
        await expect(hub.send({ entityId: 'lock.front_door', action: 'unlock' })).rejects.toThrow(/confirmed/);
        await expect(hub.send({ entityId: 'lock.front_door', action: 'unlock', confirmed: false })).rejects.toThrow(/confirmed/);
        expect(now().last('call_service')).toBeUndefined();
        void hub.send({ entityId: 'lock.front_door', action: 'unlock', confirmed: true }).catch(() => undefined);
        expect(now().last('call_service')).toMatchObject({ domain: 'lock', service: 'unlock', target: { entity_id: 'lock.front_door' } });
    });
});
