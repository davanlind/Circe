import type {
    SmartHomeCommand,
    SmartHomeDiscovery,
    SmartHomeDomain,
    SmartHomeEntity,
    SmartHomePush,
    SmartHomeSnapshot,
    SmartHomeState,
    SmartHomeStatus,
} from '@openfamily/shared';
import { applyCommand, hasSettled } from '../lib/smartHomeState';

// A make-believe house: the Smart Home page, the Kiosk card and the Settings
// picker in the demo build, and the preview a Circe without Home Assistant can
// ask for. It answers like the real one: a short wait, then a live state.
// "Shed lamp" never answers, to show a tile going back with a message.

type Json = Record<string, unknown>;
const ok = (data: unknown) => ({ success: true, data });

const STATUS: SmartHomeStatus = { connection: 'online', since: new Date().toISOString(), retryAt: null };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const device = (entityId: string, name: string, state: string, more: Partial<SmartHomeState> = {}): SmartHomeState => ({
    entityId,
    domain: entityId.slice(0, entityId.indexOf('.')) as SmartHomeDomain,
    state,
    available: state !== 'unavailable',
    name,
    deviceClass: null,
    light: null,
    climate: null,
    changedAt: ago(42),
    ...more,
});
const dimmable = (brightnessPct: number | null) => ({ light: { dimmable: true, brightnessPct } });

const DEVICES: SmartHomeState[] = [
    device('light.lounge_lamps', 'Lounge lamps', 'on', dimmable(62)),
    device('light.lounge_ceiling', 'Lounge ceiling', 'off', dimmable(null)),
    device('switch.lounge_tv', 'TV corner', 'on'),
    device('climate.lounge', 'Lounge split system', 'cool', {
        climate: { unit: 'celsius', current: 23.4, target: 22, low: null, high: null, min: 16, max: 30, step: 0.5, action: 'cooling' },
    }),
    device('scene.movie_night', 'Movie night', ago(1300)),
    device('light.kitchen_bench', 'Kitchen bench', 'on', dimmable(100)),
    device('switch.kettle', 'Kettle', 'off', { deviceClass: 'outlet' }),
    device('script.goodnight', 'Goodnight house', 'off'),
    device('scene.good_morning', 'Good morning', ago(300)),
    device('lock.front_door', 'Front door', 'locked'),
    device('binary_sensor.front_doorbell', 'Doorbell', 'off'),
    device('binary_sensor.hall_motion', 'Hall motion', 'off', { deviceClass: 'motion', changedAt: ago(3) }),
    device('binary_sensor.garage_door', 'Garage door', 'off', { deviceClass: 'garage_door' }),
    device('camera.porch', 'Porch camera', 'idle'),
    device('light.porch', 'Porch light', 'off', { light: { dimmable: false, brightnessPct: null } }),
    device('light.shed_lamp', 'Shed lamp', 'off', { light: { dimmable: false, brightnessPct: null } }),
    device('switch.pool_pump', 'Pool pump', 'unavailable'),
    device('light.main_bedroom', 'Main bedroom', 'off', dimmable(null)),
    device('binary_sensor.laundry_leak', 'Laundry leak sensor', 'off', { deviceClass: 'moisture' }),
];

const PLACES: Array<[entityId: string, room: string | null, pinned: boolean, label?: string]> = [
    ['light.lounge_lamps', 'Lounge', true],
    ['light.lounge_ceiling', 'Lounge', false],
    ['switch.lounge_tv', 'Lounge', false],
    ['climate.lounge', 'Lounge', true],
    ['scene.movie_night', 'Lounge', true],
    ['light.kitchen_bench', 'Kitchen', true],
    ['switch.kettle', 'Kitchen', true],
    ['scene.good_morning', 'Kitchen', false],
    ['lock.front_door', 'Entry', true],
    ['binary_sensor.front_doorbell', 'Entry', true],
    ['binary_sensor.hall_motion', 'Entry', true],
    ['camera.porch', 'Entry', false],
    ['light.porch', 'Entry', true],
    ['light.shed_lamp', 'Garden', false],
    ['switch.pool_pump', 'Garden', false],
    ['script.goodnight', null, true],
];

let states = new Map(DEVICES.map((state) => [state.entityId, state]));
let chosen: SmartHomeEntity[] = PLACES.map(([entityId, room, pinToKiosk, label], displayOrder) => ({
    entityId, domain: states.get(entityId)!.domain, label: label ?? null, room, pinToKiosk, displayOrder, state: null,
}));

export const demoSnapshot = (): SmartHomeSnapshot => ({
    status: STATUS,
    entities: chosen.map((entity) => ({ ...entity, state: states.get(entity.entityId) ?? null })),
});

// ── Live changes ─────────────────────────────────────────────────────────────

const listeners = new Set<(push: SmartHomePush) => void>();
let life: number | undefined;

const become = (state: SmartHomeState) => {
    const before = states.get(state.entityId);
    const changedAt = before?.state === state.state ? before.changedAt : new Date().toISOString();
    const next = { ...state, changedAt };
    states = new Map(states).set(state.entityId, next);
    listeners.forEach((listener) => listener({ type: 'smart-home', event: 'state', state: next }));
};

/** Someone walks through the hall now and then. */
const livingHouse = () => {
    const motion = states.get('binary_sensor.hall_motion');
    if (motion) become({ ...motion, state: motion.state === 'on' ? 'off' : 'on' });
};

export const subscribeDemoHouse = (listener: (push: SmartHomePush) => void): (() => void) => {
    listeners.add(listener);
    life ??= window.setInterval(livingHouse, 12_000);
    return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
            window.clearInterval(life);
            life = undefined;
        }
    };
};

const wait = (ms: number) => new Promise((resolve) => { window.setTimeout(resolve, ms); });

export const demoCommand = async (command: SmartHomeCommand): Promise<void> => {
    const state = states.get(command.entityId);
    if (!state) throw new Error('not_selected');
    if ((command.action === 'lock' || command.action === 'unlock') && command.confirmed !== true) throw new Error('confirmation_required');
    await wait(command.entityId === 'light.shed_lamp' ? 900 : 160);
    if (command.entityId === 'light.shed_lamp' || !state.available) throw new Error('home_assistant_refused');

    if (command.action === 'activate') {
        if (state.domain === 'scene') become({ ...state, state: new Date().toISOString() });
        return;
    }
    const asked = applyCommand(states.get(command.entityId) ?? state, command);
    become(asked.state === 'on' && asked.light?.dimmable && asked.light.brightnessPct === null
        ? { ...asked, light: { dimmable: true, brightnessPct: 80 } }
        : asked);
    // A bolt turns for a moment.
    if (!hasSettled(asked, command) && state.domain === 'lock') {
        window.setTimeout(() => become({ ...asked, state: command.action === 'lock' ? 'locked' : 'unlocked' }), 1400);
    }
};

// ── The API, for the Settings picker in the demo build ───────────────────────

export async function demoSmartHome(method: string, path: string, body: Json): Promise<unknown> {
    const [, , part, entityId] = path.split('/').filter(Boolean); // api, smart-home, ...
    if (!part) return ok(demoSnapshot());
    if (part === 'discover') {
        const discovery: SmartHomeDiscovery = { status: STATUS, states: [...states.values()].sort((a, b) => a.name.localeCompare(b.name)) };
        return ok(discovery);
    }
    if (part === 'reconnect') return ok({ status: STATUS });
    if (part === 'command') {
        await demoCommand(body as unknown as SmartHomeCommand);
        return { success: true };
    }
    if (part === 'order' && method === 'PUT') {
        const order = body.entityIds as string[];
        chosen = [...chosen]
            .sort((a, b) => order.indexOf(a.entityId) - order.indexOf(b.entityId))
            .map((entity, displayOrder) => ({ ...entity, displayOrder }));
        return ok(demoSnapshot());
    }
    if (part === 'entities' && entityId && method === 'DELETE') {
        chosen = chosen.filter((entity) => entity.entityId !== entityId);
        return ok(demoSnapshot());
    }
    if (part === 'entities' && entityId && method === 'PUT') {
        const patch = body as Partial<SmartHomeEntity>;
        if (chosen.some((entity) => entity.entityId === entityId)) {
            chosen = chosen.map((entity) => (entity.entityId === entityId ? { ...entity, ...patch } : entity));
        } else {
            chosen = [...chosen, {
                entityId, domain: entityId.slice(0, entityId.indexOf('.')) as SmartHomeDomain,
                label: null, room: null, pinToKiosk: false, displayOrder: chosen.length, state: null, ...patch,
            }];
        }
        return ok(demoSnapshot());
    }
    return undefined;
}
