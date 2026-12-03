// Cast a Spell: "Cast" on a card about the house. Only POST
// /api/circe/spells/execute calls this, after a person tapped the card: the
// conversation never does.
//
// The commands go through the same gate as the Smart Home page
// (services/smartHome/command.ts) and Home Assistant's own state_changed events
// then light the tiles on every screen, so there is nothing to broadcast here.

import type { CastConflict, CastDeviceFailure, CastExecuteResult, CastSmartHomeItem, SmartHomeCommand } from '@openfamily/shared';
import logger from '../../lib/logger';
import { checkCommand, CommandRefused, sendCommand } from '../smartHome/command';
import { HomeAssistantError } from '../smartHome/haSocket';
import { hubOf, stateOf } from '../smartHome/hubs';
import { CastConflictError } from './execute';

/** The item as the Smart Home bridge takes it. Its Zod schema already matched the service to the device. */
export const commandOf = ({ entityId, service, brightnessPct, temperature, confirmed }: CastSmartHomeItem): SmartHomeCommand => {
    switch (service) {
        case 'light/turn_on': return { entityId, action: 'turn_on', ...(brightnessPct === null ? {} : { brightnessPct }) };
        case 'light/turn_off': return { entityId, action: 'turn_off' };
        case 'switch/toggle': return { entityId, action: 'toggle' };
        case 'scene/turn_on':
        case 'script/turn_on': return { entityId, action: 'activate' };
        case 'climate/set_temperature': return { entityId, action: 'set_temperature', temperature: temperature! };
        case 'lock/lock': return { entityId, action: 'lock', confirmed: confirmed === true };
        case 'lock/unlock': return { entityId, action: 'unlock', confirmed: confirmed === true };
    }
};

/**
 * Sends a confirmed card to the house. Everything is checked before the first
 * command leaves: a card is refused whole, or its devices are asked one by one.
 * Throws a CommandRefused, a CastConflictError or, when no device did it, the
 * first HomeAssistantError.
 */
export const executeSmartHome = async (
    familyId: string,
    items: readonly CastSmartHomeItem[],
    actorId: string | null | undefined,
): Promise<CastExecuteResult> => {
    const commands = items.map((item) => ({ item, command: commandOf(item) }));
    const conflicts: CastConflict[] = [];
    for (const { item, command } of commands) {
        try {
            await checkCommand(familyId, command);
        } catch (error) {
            if (!(error instanceof CommandRefused) || error.code !== 'not_selected') throw error;
            conflicts.push({ ref: item.ref, reason: 'device_not_selected' });
            continue;
        }
        if (item.service === 'switch/toggle' && stateOf(familyId, item.entityId)?.state !== item.expectedState) {
            conflicts.push({ ref: item.ref, reason: 'device_changed' });
        }
    }
    if (conflicts.length > 0) throw new CastConflictError(conflicts);
    if (hubOf(familyId)?.status.connection !== 'online') throw new CommandRefused('home_assistant_offline');

    const ids: string[] = [];
    const failed: CastDeviceFailure[] = [];
    let firstError: HomeAssistantError | null = null;
    for (const { item, command } of commands) {
        try {
            await sendCommand(familyId, command, actorId);
            ids.push(item.entityId);
        } catch (error) {
            if (!(error instanceof HomeAssistantError) && !(error instanceof CommandRefused)) throw error;
            logger.warn('cast_spell.device_failed', { service: item.service, entity: item.entityId, code: error.code, reason: error.message });
            failed.push({ ref: item.ref, reason: error.code });
            if (error instanceof HomeAssistantError) firstError ??= error;
        }
    }
    if (ids.length === 0) throw firstError ?? new CommandRefused(failed[0]?.reason ?? 'home_assistant_offline');
    return { kind: 'smart_home_action', saved: ids.length, ids, pendingApproval: false, ...(failed.length > 0 ? { failed } : {}) };
};
