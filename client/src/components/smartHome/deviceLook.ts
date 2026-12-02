import {
    AirVent, BatteryLow, BatteryMedium, Bell, BellRing, Cctv, CircleDot, Dog, DoorClosed, DoorOpen, Droplets, Flame, Footprints,
    House, Lightbulb, Lock, LockOpen, Plug, Power, ScrollText, ShieldAlert, Snowflake, SunMoon, Thermometer, Wifi, type LucideIcon,
} from 'lucide-react';
import type { SmartHomeClimate, SmartHomeDomain, SmartHomeState } from '@openfamily/shared';
import type { TFunction } from 'i18next';
import type { HouseholdUnits } from '@openfamily/shared';
import { formatNumber } from '../../i18n/format';

// What a device looks like and how its state reads. Small line icons, as
// everywhere under 20px (Emblems mark sections).

/** What a binary sensor watches, by Home Assistant's device class. */
type SensorKind = 'motion' | 'door' | 'doorbell' | 'presence' | 'moisture' | 'alarm' | 'lock' | 'battery' | 'connectivity' | 'other';

const SENSOR_KINDS: Record<string, SensorKind> = {
    motion: 'motion', moving: 'motion', vibration: 'motion', sound: 'motion',
    door: 'door', garage_door: 'door', opening: 'door', window: 'door',
    occupancy: 'presence', presence: 'presence',
    moisture: 'moisture',
    smoke: 'alarm', gas: 'alarm', carbon_monoxide: 'alarm', problem: 'alarm', safety: 'alarm', tamper: 'alarm', heat: 'alarm',
    lock: 'lock', battery: 'battery', connectivity: 'connectivity',
};

/** Doorbells have no class of their own (some say "occupancy"): their name tells. */
const DOORBELL = /door ?bell|doorbell|\bchime\b|sonnette|klingel|timbre|campainha|звонок|门铃/i;

export const sensorKind = (state: SmartHomeState, name: string): SensorKind => {
    if (DOORBELL.test(name) || DOORBELL.test(state.entityId.replace(/_/g, ' '))) {
        const kind = SENSOR_KINDS[state.deviceClass ?? ''];
        // A doorbell's battery or its motion sensor is not its button.
        if (kind === undefined || kind === 'presence') return 'doorbell';
    }
    return SENSOR_KINDS[state.deviceClass ?? ''] ?? 'other';
};

const SENSOR_ICONS: Record<SensorKind, [off: LucideIcon, on: LucideIcon]> = {
    motion: [Footprints, Footprints],
    door: [DoorClosed, DoorOpen],
    doorbell: [Bell, BellRing],
    presence: [House, House],
    moisture: [Droplets, Droplets],
    alarm: [ShieldAlert, ShieldAlert],
    lock: [Lock, LockOpen],
    battery: [BatteryMedium, BatteryLow],
    connectivity: [Wifi, Wifi],
    other: [CircleDot, CircleDot],
};

const DOMAIN_ICONS: Record<SmartHomeDomain, LucideIcon> = {
    light: Lightbulb, switch: Power, scene: SunMoon, script: ScrollText, lock: Lock, binary_sensor: CircleDot, camera: Cctv, climate: Thermometer,
};

export const deviceIcon = (domain: SmartHomeDomain, state: SmartHomeState | null, name = ''): LucideIcon => {
    if (!state) return DOMAIN_ICONS[domain];
    if (domain === 'binary_sensor') return SENSOR_ICONS[sensorKind(state, name)][state.state === 'on' ? 1 : 0];
    if (domain === 'lock') return ['unlocked', 'open', 'unlocking', 'opening'].includes(state.state) ? LockOpen : Lock;
    if (domain === 'switch' && state.deviceClass === 'outlet') return Plug;
    if (domain === 'switch' && /\b(dog|cat|pet)\b/i.test(name)) return Dog;
    if (domain === 'climate') {
        if (state.climate?.action === 'cooling') return Snowflake;
        if (state.climate?.action === 'heating') return Flame;
        if (state.state === 'fan_only' || state.state === 'dry') return AirVent;
    }
    return DOMAIN_ICONS[domain];
};

export type Tone = 'calm' | 'lit' | 'alarm';

/** A badge's tone: lit while something is open, moving or ringing, alarm for water, smoke or a jammed bolt. */
export const badgeTone = (state: SmartHomeState | null, name: string): Tone => {
    if (!state?.available) return 'calm';
    if (state.domain === 'lock') return state.state === 'jammed' ? 'alarm' : state.state === 'locked' ? 'calm' : 'lit';
    if (state.domain === 'camera') return state.state === 'recording' || state.state === 'streaming' ? 'lit' : 'calm';
    if (state.state !== 'on') return 'calm';
    const kind = sensorKind(state, name);
    return kind === 'alarm' || kind === 'moisture' || kind === 'battery' ? 'alarm' : kind === 'connectivity' ? 'calm' : 'lit';
};

const KNOWN_MODES = ['off', 'heat', 'cool', 'heat_cool', 'auto', 'dry', 'fan_only'];
const KNOWN_LOCK = ['locked', 'unlocked', 'locking', 'unlocking', 'jammed', 'open', 'opening'];
const KNOWN_CAMERA = ['idle', 'recording', 'streaming'];
const KNOWN_ACTIONS = ['heating', 'cooling', 'drying', 'fan', 'idle', 'off', 'preheating', 'defrosting'];

/** The state in words, in the reader's language; Home Assistant's own word when it is new to Circe. */
export const stateText = (state: SmartHomeState | null, name: string, t: TFunction<'smartHome'>): string => {
    if (!state) return t('states.unknown');
    if (!state.available) return t('states.unavailable');
    if (state.state === 'unknown' && state.domain !== 'scene' && state.domain !== 'script') return t('states.unknown');
    switch (state.domain) {
        case 'binary_sensor':
            return t(`sensors.${sensorKind(state, name)}.${state.state === 'on' ? 'on' : 'off'}`);
        case 'lock':
            return KNOWN_LOCK.includes(state.state) ? t(`locks.${state.state}` as 'locks.locked') : state.state;
        case 'camera':
            return KNOWN_CAMERA.includes(state.state) ? t(`cameras.${state.state}` as 'cameras.idle') : state.state;
        case 'climate': {
            const action = state.climate?.action;
            if (action && action !== 'off' && KNOWN_ACTIONS.includes(action)) return t(`climate.actions.${action}` as 'climate.actions.idle');
            return KNOWN_MODES.includes(state.state) ? t(`climate.modes.${state.state}` as 'climate.modes.off') : state.state;
        }
        case 'light':
            return state.state === 'on' && state.light?.brightnessPct != null
                ? t('states.onAt', { percent: state.light.brightnessPct })
                : state.state === 'on' ? t('states.on') : t('states.off');
        case 'script':
            return state.state === 'on' ? t('states.running') : '';
        case 'scene':
            return '';
        default:
            return state.state === 'on' ? t('states.on') : state.state === 'off' ? t('states.off') : state.state;
    }
};

/** A temperature as Home Assistant gave it, in the household's unit. */
export const formatClimate = (value: number, unit: SmartHomeClimate['unit'], units: HouseholdUnits): string => {
    const shown = unit === units.temperature
        ? value
        : units.temperature === 'fahrenheit' ? (value * 9) / 5 + 32 : ((value - 32) * 5) / 9;
    return `${formatNumber(shown, { maximumFractionDigits: 1 })}°`;
};
