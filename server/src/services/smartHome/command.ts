import type { SmartHomeCommand, SmartHomeCommandError } from '@openfamily/shared';
import { query } from '../../db';
import logger from '../../lib/logger';
import type { FamilyHub } from './familyHub';
import { hubOf } from './hubs';
import { isSupported, lacksConfirmation } from './mapper';

/**
 * One command to one device, with every rule that stands in front of it. The
 * Smart Home page, the Kiosk and Cast a Spell all come through here, so none
 * of them can reach what the parents did not choose, or move a lock unasked.
 */

/** Refused by Circe: nothing was sent to Home Assistant. */
export class CommandRefused extends Error {
    constructor(readonly code: SmartHomeCommandError) {
        super(code);
        this.name = 'CommandRefused';
    }
}

export const COMMAND_STATUS: Readonly<Record<SmartHomeCommandError, number>> = {
    invalid_request: 400,
    unsupported_action: 400,
    temperature_out_of_range: 400,
    not_selected: 404,
    confirmation_required: 428,
    home_assistant_refused: 502,
    home_assistant_offline: 503,
    home_assistant_timeout: 504,
};

/** Throws a CommandRefused when the command may not be sent. Sends nothing. */
export const checkCommand = async (familyId: string, command: SmartHomeCommand): Promise<FamilyHub> => {
    if (!isSupported(command)) throw new CommandRefused('unsupported_action');
    // Before anything else is looked up: a door never moves on a stray tap.
    if (lacksConfirmation(command)) throw new CommandRefused('confirmation_required');

    // Only what the household put in Circe, whatever else the token could reach.
    const chosen = await query(
        'SELECT 1 FROM smart_home_entities WHERE user_id = $1 AND entity_id = $2',
        [familyId, command.entityId]
    );
    if (chosen.rows.length === 0) throw new CommandRefused('not_selected');

    const hub = hubOf(familyId);
    if (!hub) throw new CommandRefused('home_assistant_offline');
    if (command.action === 'set_temperature') {
        const climate = hub.state(command.entityId)?.climate;
        if (climate && (command.temperature < climate.min || command.temperature > climate.max)) {
            throw new CommandRefused('temperature_out_of_range');
        }
    }
    return hub;
};

/** Resolves once Home Assistant has run it. Throws a CommandRefused or a HomeAssistantError. */
export const sendCommand = async (familyId: string, command: SmartHomeCommand, actorId: string | null | undefined): Promise<void> => {
    const hub = await checkCommand(familyId, command);
    await hub.send(command);
    // A door that moved is worth a line; a light is not.
    if (command.action === 'lock' || command.action === 'unlock') {
        logger.info('smart_home.lock_command', { action: command.action, entity: command.entityId, userId: actorId });
    }
};
