import type { SmartHomeCommand, SmartHomeEntity, SmartHomeState } from '@openfamily/shared';

// What a tap on a Smart Home control looks like before Home Assistant has
// answered, and when the real state has caught up with it. Pure: the hook
// (lib/smartHome.ts) and the demo house (demo/smartHome.ts) both use it.

/** The state a command leads to. A lock only says it is moving: the door has the last word. */
export const applyCommand = (state: SmartHomeState, command: SmartHomeCommand): SmartHomeState => {
    switch (command.action) {
        case 'turn_on':
            return {
                ...state,
                state: 'on',
                light: state.light && {
                    ...state.light,
                    brightnessPct: state.light.dimmable ? command.brightnessPct ?? state.light.brightnessPct : null,
                },
            };
        case 'turn_off':
            return { ...state, state: 'off', light: state.light && { ...state.light, brightnessPct: null } };
        case 'toggle':
            return { ...state, state: state.state === 'on' ? 'off' : 'on' };
        case 'activate':
            return state;
        case 'set_temperature':
            return { ...state, climate: state.climate && { ...state.climate, target: command.temperature } };
        case 'lock':
            return { ...state, state: 'locking' };
        case 'unlock':
            return { ...state, state: 'unlocking' };
    }
};

/** Home Assistant rounds brightness to 1/255, and some bulbs to their own steps. */
const BRIGHTNESS_SLACK = 3;

/** Whether the live state is what the command asked for (or can no longer become it). */
export const hasSettled = (live: SmartHomeState, command: SmartHomeCommand): boolean => {
    if (!live.available) return true;
    switch (command.action) {
        case 'turn_on':
            return live.state === 'on' && (command.brightnessPct === undefined
                || (live.light?.brightnessPct != null && Math.abs(live.light.brightnessPct - command.brightnessPct) <= BRIGHTNESS_SLACK));
        case 'turn_off':
            return live.state === 'off';
        case 'set_temperature':
            return live.climate?.target === command.temperature;
        case 'lock':
            return live.state === 'locked' || live.state === 'jammed';
        case 'unlock':
            return live.state === 'unlocked' || live.state === 'open' || live.state === 'jammed';
        case 'toggle':
        case 'activate':
            // Only the caller knows which way it was flipped: see Pending.state.
            return false;
    }
};

/**
 * How long the shown state may wait for the live one after Home Assistant said
 * yes. Past it the live state wins, whatever it is. A bolt takes its time.
 */
export const settleMs = (command: SmartHomeCommand): number =>
    (command.action === 'lock' || command.action === 'unlock' ? 15_000 : command.action === 'activate' ? 1_200 : 3_000);

/** A command on its way, and the state shown meanwhile. */
export interface Pending {
    token: number;
    command: SmartHomeCommand;
    state: SmartHomeState;
}

/** True once a live state makes the pending one unnecessary. */
export const isOvertaken = (pending: Pending, live: SmartHomeState): boolean =>
    (pending.command.action === 'toggle'
        ? !live.available || live.state === pending.state.state
        : hasSettled(live, pending.command));

export const withPending = (entity: SmartHomeEntity, pending: Pending | undefined): SmartHomeEntity =>
    (pending ? { ...entity, state: pending.state } : entity);

/** On, for a tile's hearth glow: a lit light, a running switch or script, an open door... */
export const isGlowing = (state: SmartHomeState | null): boolean => {
    if (!state?.available) return false;
    if (state.domain === 'climate') return state.state !== 'off' && state.climate?.action !== 'off' && state.climate?.action !== 'idle';
    return state.state === 'on';
};

export const displayName = (entity: SmartHomeEntity): string => {
    const id = entity.entityId.slice(entity.entityId.indexOf('.') + 1).replace(/_+/g, ' ');
    return entity.label ?? entity.state?.name ?? id.charAt(0).toUpperCase() + id.slice(1);
};

export interface SmartHomeRoom {
    /** Null for the devices without a room. */
    name: string | null;
    entities: SmartHomeEntity[];
}

/** Rooms in the order of their first device ("lounge" is "Lounge"); what has no room comes last. */
export const byRoom = (entities: readonly SmartHomeEntity[]): SmartHomeRoom[] => {
    const rooms = new Map<string, SmartHomeRoom>();
    for (const entity of entities) {
        const key = entity.room?.toLocaleLowerCase() ?? '';
        const room = rooms.get(key);
        if (room) room.entities.push(entity);
        else rooms.set(key, { name: entity.room, entities: [entity] });
    }
    return [...rooms.values()].sort((a, b) => Number(a.name === null) - Number(b.name === null));
};
