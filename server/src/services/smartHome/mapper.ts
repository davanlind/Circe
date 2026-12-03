import type {
    SmartHomeClimate,
    SmartHomeCommand,
    SmartHomeDomain,
    SmartHomeLight,
    SmartHomeState,
} from '@openfamily/shared';

/**
 * Between Home Assistant's words and Circe's: its states reduced to what Circe
 * shows, and Circe's commands turned into Home Assistant services. Pure, so
 * that every device's shape can be tested without a house.
 */

export const SMART_HOME_DOMAINS: readonly SmartHomeDomain[] = [
    'light', 'switch', 'scene', 'script', 'lock', 'binary_sensor', 'camera', 'climate',
];

export type TemperatureUnit = SmartHomeClimate['unit'];

/** Home Assistant's entity ids: lower case, digits and underscores, one dot. */
const ENTITY_ID = /^([a-z0-9_]+)\.[a-z0-9_]+$/;

/** The entity's domain when Circe shows it, null for anything else ("sensor.power", "nonsense"). */
export const domainOf = (entityId: unknown): SmartHomeDomain | null => {
    if (typeof entityId !== 'string' || entityId.length > 255) return null;
    const domain = ENTITY_ID.exec(entityId)?.[1];
    return (SMART_HOME_DOMAINS as readonly string[]).includes(domain ?? '') ? (domain as SmartHomeDomain) : null;
};

const asObject = (value: unknown): Record<string, unknown> =>
    (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const asText = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const asNumber = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// Every colour mode but these two has a brightness.
const PLAIN_COLOR_MODES = new Set(['onoff', 'unknown']);
// What lights said before colour modes: the bit for "can be dimmed".
const LEGACY_SUPPORT_BRIGHTNESS = 1;

const lightOf = (state: string, attributes: Record<string, unknown>): SmartHomeLight => {
    const modes = attributes.supported_color_modes;
    const brightness = asNumber(attributes.brightness);
    const dimmable = Array.isArray(modes)
        ? modes.some((mode) => typeof mode === 'string' && !PLAIN_COLOR_MODES.has(mode))
        : brightness !== null || ((asNumber(attributes.supported_features) ?? 0) & LEGACY_SUPPORT_BRIGHTNESS) !== 0;
    return {
        dimmable,
        // 0 to 255 there. A light that is on is never 0%.
        brightnessPct: dimmable && state === 'on' && brightness !== null
            ? Math.min(100, Math.max(1, Math.round((brightness / 255) * 100)))
            : null,
    };
};

const climateOf = (attributes: Record<string, unknown>, unit: TemperatureUnit): SmartHomeClimate => {
    const step = asNumber(attributes.target_temp_step);
    return {
        unit,
        current: asNumber(attributes.current_temperature),
        target: asNumber(attributes.temperature),
        low: asNumber(attributes.target_temp_low),
        high: asNumber(attributes.target_temp_high),
        min: asNumber(attributes.min_temp) ?? (unit === 'celsius' ? 7 : 45),
        max: asNumber(attributes.max_temp) ?? (unit === 'celsius' ? 35 : 95),
        step: step !== null && step > 0 ? step : unit === 'celsius' ? 0.5 : 1,
        action: asText(attributes.hvac_action),
    };
};

/** "light.front_porch" → "Front porch", for an entity Home Assistant gave no name. */
export const nameFromId = (entityId: string): string => {
    const words = entityId.slice(entityId.indexOf('.') + 1).replace(/_+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A state object of get_states or state_changed; null for one Circe does not show. */
export const mapState = (raw: unknown, unit: TemperatureUnit = 'celsius'): SmartHomeState | null => {
    const entity = asObject(raw);
    const domain = domainOf(entity.entity_id);
    const state = asText(entity.state);
    if (!domain || !state) return null;
    const entityId = entity.entity_id as string;
    const attributes = asObject(entity.attributes);
    const changedAt = Date.parse(String(entity.last_changed ?? ''));
    return {
        entityId,
        domain,
        state,
        available: state !== 'unavailable',
        name: (asText(attributes.friendly_name) ?? nameFromId(entityId)).slice(0, 120),
        deviceClass: asText(attributes.device_class),
        light: domain === 'light' ? lightOf(state, attributes) : null,
        climate: domain === 'climate' ? climateOf(attributes, unit) : null,
        changedAt: Number.isFinite(changedAt) ? new Date(changedAt).toISOString() : null,
    };
};

/** get_config's unit system, which climate entities report in. */
export const temperatureUnitOf = (config: unknown): TemperatureUnit =>
    (asText(asObject(asObject(config).unit_system).temperature) === '°F' ? 'fahrenheit' : 'celsius');

// ─── Commands ────────────────────────────────────────────────────────────────

/** What can be asked of each domain. Sensors and cameras are only looked at. */
export const ACTIONS: Readonly<Record<SmartHomeDomain, ReadonlyArray<SmartHomeCommand['action']>>> = {
    light: ['turn_on', 'turn_off'],
    switch: ['toggle'],
    scene: ['activate'],
    script: ['activate'],
    lock: ['lock', 'unlock'],
    climate: ['set_temperature'],
    binary_sensor: [],
    camera: [],
};

export const isSupported = (command: SmartHomeCommand): boolean => {
    const domain = domainOf(command.entityId);
    return domain !== null && ACTIONS[domain].includes(command.action);
};

/**
 * The lock guard: a door never moves on a stray tap. Locking asks too, since
 * it can shut someone out as surely as unlocking lets someone in.
 */
export const lacksConfirmation = (command: SmartHomeCommand): boolean =>
    (command.action === 'lock' || command.action === 'unlock') && command.confirmed !== true;

/** The fields of call_service, next to its id and type. */
export interface ServiceCall {
    domain: string;
    service: string;
    service_data: Record<string, unknown>;
    target: { entity_id: string };
}

/**
 * The Home Assistant service behind a command. Throws for a command its domain
 * does not have, and for a lock without its confirmation: the routes answer
 * those before, and nothing reaches a door if one ever forgets to.
 */
export const serviceCallFor = (command: SmartHomeCommand): ServiceCall => {
    const domain = domainOf(command.entityId);
    if (!domain || !isSupported(command)) throw new Error(`Unsupported command: ${command.action}`);
    if (lacksConfirmation(command)) throw new Error('A lock only moves once a person confirmed it');
    const call = (service: string, data: Record<string, unknown> = {}): ServiceCall =>
        ({ domain, service, service_data: data, target: { entity_id: command.entityId } });

    switch (command.action) {
        case 'turn_on':
            return call('turn_on', command.brightnessPct === undefined ? {} : { brightness_pct: command.brightnessPct });
        case 'turn_off':
            return call('turn_off');
        case 'toggle':
            return call('toggle');
        case 'activate':
            return call('turn_on');
        case 'set_temperature':
            return call('set_temperature', { temperature: command.temperature });
        case 'lock':
            return call('lock');
        case 'unlock':
            return call('unlock');
    }
};
