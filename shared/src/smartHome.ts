// Circe Smart Home Hub: the family's Home Assistant devices on the Smart Home
// page and the Kiosk. The server keeps one WebSocket open to Home Assistant
// (server/src/services/smartHome), so its address and token never reach a
// browser: everything here is what a browser may see. Types only: the server
// and the client import them with `import type`, so nothing here runs.

/** The Home Assistant domains Circe shows. Everything else is ignored. */
export type SmartHomeDomain =
    | 'light'
    | 'switch'
    | 'scene'
    | 'script'
    | 'lock'
    | 'binary_sensor'
    | 'camera'
    | 'climate';

/**
 * The server's connection to Home Assistant.
 * `offline`: it was lost, or never worked, and is being retried.
 * `auth_failed`: Home Assistant refused the saved token. Not retried (it may
 * ban an address that keeps failing) until the integration is saved again or a
 * parent asks for it.
 */
export type SmartHomeConnection = 'unconfigured' | 'connecting' | 'online' | 'offline' | 'auth_failed';

export interface SmartHomeStatus {
    connection: SmartHomeConnection;
    /** When it last became this, ISO. */
    since: string | null;
    /** Offline only: when the next attempt is due, ISO. */
    retryAt: string | null;
}

export interface SmartHomeLight {
    dimmable: boolean;
    /** 1 to 100 while the light is on, when it reports one. */
    brightnessPct: number | null;
}

export interface SmartHomeClimate {
    /** The unit Home Assistant works in, which every temperature here and in a command is in. */
    unit: 'celsius' | 'fahrenheit';
    current: number | null;
    /** The single target; null for a range (`low` to `high`) or when there is none. */
    target: number | null;
    low: number | null;
    high: number | null;
    min: number;
    max: number;
    step: number;
    /** What it is doing now, e.g. "heating", when Home Assistant says. */
    action: string | null;
}

/** One entity as Home Assistant last reported it, reduced to what Circe shows. */
export interface SmartHomeState {
    entityId: string;
    domain: SmartHomeDomain;
    /** Home Assistant's own word: "on", "off", "locked", "heat", "unavailable"... */
    state: string;
    /** False when Home Assistant cannot reach the device. */
    available: boolean;
    /** Home Assistant's friendly name. */
    name: string;
    /** "motion", "door", "occupancy"... for a binary sensor; also set on some switches. */
    deviceClass: string | null;
    light: SmartHomeLight | null;
    climate: SmartHomeClimate | null;
    /** When `state` last changed, ISO. */
    changedAt: string | null;
}

/** An entity the household chose, with its own label, room and place. */
export interface SmartHomeEntity {
    entityId: string;
    domain: SmartHomeDomain;
    /** The household's name for it; null shows Home Assistant's. */
    label: string | null;
    room: string | null;
    pinToKiosk: boolean;
    displayOrder: number;
    /** Null when Home Assistant has not reported it (offline, or removed there). */
    state: SmartHomeState | null;
}

/** GET /api/smart-home */
export interface SmartHomeSnapshot {
    status: SmartHomeStatus;
    /** In display order. */
    entities: SmartHomeEntity[];
}

/** GET /api/smart-home/discover: every entity of a supported domain, chosen or not. */
export interface SmartHomeDiscovery {
    status: SmartHomeStatus;
    states: SmartHomeState[];
}

/** PUT /api/smart-home/entities/:entityId: adds the entity, or changes the fields sent. */
export interface SmartHomeEntityUpdate {
    label?: string | null;
    room?: string | null;
    pinToKiosk?: boolean;
}

/** PUT /api/smart-home/order: every chosen entity, in its new order. */
export interface SmartHomeOrderUpdate {
    entityIds: string[];
}

/**
 * POST /api/smart-home/command. Only on an entity the household chose.
 * A lock moves only with `confirmed: true`, which the app sends after a person
 * said yes to a prompt; without it the server answers 428 confirmation_required.
 */
export type SmartHomeCommand =
    | { entityId: string; action: 'turn_on'; brightnessPct?: number }
    | { entityId: string; action: 'turn_off' }
    | { entityId: string; action: 'toggle' }
    | { entityId: string; action: 'activate' }
    | { entityId: string; action: 'set_temperature'; temperature: number }
    | { entityId: string; action: 'lock' | 'unlock'; confirmed?: boolean };

export type SmartHomeAction = SmartHomeCommand['action'];

export type SmartHomeCommandError =
    | 'invalid_request'
    | 'unsupported_action'
    | 'not_selected'
    | 'confirmation_required'
    | 'temperature_out_of_range'
    /** Not connected to Home Assistant: nothing was sent. */
    | 'home_assistant_offline'
    /** Home Assistant answered no. */
    | 'home_assistant_refused'
    /** No answer in time: the device may still act. */
    | 'home_assistant_timeout';

/**
 * Pushed on Circe's own WebSocket, besides the usual {type: 'update'} messages.
 * A change to the chosen entities, or a fresh connection to Home Assistant,
 * comes as {type: 'update', entity: 'smart-home'}: fetch the snapshot again.
 */
export type SmartHomePush =
    | { type: 'smart-home'; event: 'state'; state: SmartHomeState }
    /** The entity left Home Assistant. */
    | { type: 'smart-home'; event: 'removed'; entityId: string }
    | { type: 'smart-home'; event: 'status'; status: SmartHomeStatus };
