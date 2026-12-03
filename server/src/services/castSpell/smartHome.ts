// Cast a Spell and the house: looking at the devices, and proposing to use
// them. Nothing here sends anything to Home Assistant: the states come from the
// live connection's memory, and an action becomes a card. Sending is
// smartHomeExecute.ts, behind POST /api/circe/spells/execute.
//
// Only the devices the parents chose in Settings > Smart Home exist here. For
// any other, Gemini is told the same thing whether or not the house has it.

import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { CastSmartHomeItemProposal, SmartHomeConnection, SmartHomeEntity } from '@openfamily/shared';
import { loadEntities } from '../smartHome/entities';
import { statusOf } from '../smartHome/hubs';
import { nameFromId } from '../smartHome/mapper';
import { compact } from './compact';
import type { ProposalOutcome } from './proposals';
import type { CastContext } from './readTools';
import type { SmartHomeActionArgs, SmartHomeArgs } from './schemas';

/** Said to Gemini, which puts it in its own words. */
const CONNECTION_NOTES: Readonly<Record<Exclude<SmartHomeConnection, 'online'>, string>> = {
    unconfigured: 'Home Assistant is not connected to Circe. A parent can connect it on the Integrations page.',
    connecting: 'Circe is connecting to Home Assistant right now. Try again in a moment. The states are the last known ones.',
    offline: 'Home Assistant is not answering. Circe keeps trying by itself. The states are the last known ones and nothing can be switched.',
    auth_failed: 'Home Assistant refused Circe\'s access token. A parent has to save a new one on the Integrations page. Nothing can be switched.',
};

const nameOf = (entity: SmartHomeEntity): string => entity.label ?? entity.state?.name ?? nameFromId(entity.entityId);

const deviceOf = (entity: SmartHomeEntity): Record<string, unknown> => {
    const { domain, state } = entity;
    const climate = state?.climate;
    return compact({
        entity_id: entity.entityId,
        name: nameOf(entity),
        kind: domain,
        // A scene's state is only the time it was last run.
        state: domain === 'scene' ? null : state?.state ?? 'unknown',
        reachable: state && !state.available ? false : null,
        brightness_pct: state?.light?.brightnessPct,
        dimmable: state?.light?.dimmable ? true : null,
        sensor: domain === 'binary_sensor' ? state?.deviceClass : null,
        temperature: climate
            ? compact({
                unit: climate.unit === 'fahrenheit' ? '°F' : '°C',
                now: climate.current,
                set_to: climate.target,
                range_low: climate.low,
                range_high: climate.high,
                min: climate.min,
                max: climate.max,
                doing: climate.action,
            })
            : null,
    });
};

/** get_smart_home_devices */
export const readSmartHome = async (context: CastContext, args: z.infer<typeof SmartHomeArgs>): Promise<Record<string, unknown>> => {
    const { connection } = statusOf(context.familyId);
    const entities = await loadEntities(context.familyId, context.read);
    const includes = (text: string | null, wanted: string) => Boolean(text?.toLowerCase().includes(wanted.toLowerCase()));
    const shown = entities
        .filter((entity) => !args.kind || entity.domain === args.kind)
        .filter((entity) => !args.room || includes(entity.room, args.room))
        .filter((entity) => !args.query || includes(nameOf(entity), args.query) || includes(entity.room, args.query));

    // "lounge" and "Lounge" are one room; the first spelling is kept.
    const rooms = new Map<string, { room: string; devices: Array<Record<string, unknown>> }>();
    for (const entity of shown) {
        const key = entity.room?.toLowerCase() ?? '';
        const room = rooms.get(key) ?? { room: entity.room ?? 'no room', devices: [] };
        room.devices.push(deviceOf(entity));
        rooms.set(key, room);
    }
    return {
        home_assistant: connection,
        ...(connection === 'online' ? {} : { note: CONNECTION_NOTES[connection] }),
        ...(entities.length === 0 && connection !== 'unconfigured'
            ? { nothing_chosen: 'No device is shared with Circe yet. A parent chooses them in Settings > Smart Home.' }
            : {}),
        devices_in_circe: entities.length,
        rooms: [...rooms.values()],
    };
};

type DeviceAction = z.infer<typeof SmartHomeActionArgs>['actions'][number];

/** The line of the card, or why there cannot be one. */
const lineFor = (action: DeviceAction, ref: string, entities: readonly SmartHomeEntity[]):
    | { item: CastSmartHomeItemProposal }
    | { refused: Record<string, unknown> } => {
    const no = (reason: string, more: Record<string, unknown> = {}) => ({ refused: { entity_id: action.entity_id, reason, ...more } });
    const entity = entities.find((candidate) => candidate.entityId === action.entity_id);
    if (!entity) return no('not one of the devices chosen in Settings > Smart Home: use an entity_id from get_smart_home_devices');
    const { state } = entity;
    if (!state || !state.available) return no('the device cannot be reached right now');
    if (action.brightness_pct !== undefined && !state.light?.dimmable) return no('this light cannot be dimmed: leave out brightness_pct');
    const { climate } = state;
    if (action.service === 'climate/set_temperature') {
        if (climate && climate.target === null && (climate.low !== null || climate.high !== null)) {
            return no('it is set to a range, which can only be changed in Home Assistant');
        }
        if (climate && (action.temperature! < climate.min || action.temperature! > climate.max)) {
            return no('temperature out of range', { min: climate.min, max: climate.max, unit: climate.unit });
        }
    }
    return {
        item: {
            ref,
            entityId: entity.entityId,
            service: action.service,
            brightnessPct: action.brightness_pct ?? null,
            temperature: action.temperature ?? null,
            expectedState: action.service === 'switch/toggle' ? state.state : null,
            domain: entity.domain,
            name: nameOf(entity),
            room: entity.room,
            state: state.state,
            dimmable: state.light?.dimmable ?? false,
            climate: climate ? { unit: climate.unit, target: climate.target, min: climate.min, max: climate.max } : null,
        },
    };
};

/** propose_smart_home_action: a card, never a command. */
export const proposeSmartHome = async (args: z.infer<typeof SmartHomeActionArgs>, context: CastContext): Promise<ProposalOutcome> => {
    const { connection } = statusOf(context.familyId);
    if (connection !== 'online') {
        return { ok: false, error: 'home_assistant_unavailable', details: { home_assistant: connection, note: CONNECTION_NOTES[connection] } };
    }
    const entities = await loadEntities(context.familyId, context.read);
    const items: CastSmartHomeItemProposal[] = [];
    const refused: Array<Record<string, unknown>> = [];
    args.actions.forEach((action, index) => {
        const line = lineFor(action, `d${index + 1}`, entities);
        if ('item' in line) items.push(line.item);
        else refused.push(line.refused);
    });
    if (items.length === 0) return { ok: false, error: 'no_card_made', details: { refused } };
    return {
        ok: true,
        proposal: { id: randomUUID(), kind: 'smart_home_action', items },
        ...(refused.length > 0 ? { note: `Left out of the card: ${JSON.stringify(refused)}` } : {}),
    };
};
