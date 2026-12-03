import type { SmartHomeDomain, SmartHomeEntity } from '@openfamily/shared';
import { query, type QueryFn } from '../../db';
import { stateOf } from './hubs';
import { domainOf } from './mapper';

interface EntityRow {
    entity_id: string;
    label: string | null;
    room: string | null;
    display_order: number;
    pin_to_kiosk: boolean;
}

/**
 * The devices the parents chose in Settings > Smart Home, in display order,
 * with their live states: the only ones anything in Circe may show or command.
 * Cast a Spell passes its read-only handle as `run`.
 */
export const loadEntities = async (familyId: string, run: QueryFn = query): Promise<SmartHomeEntity[]> => {
    const result = await run(
        `SELECT entity_id, label, room, display_order, pin_to_kiosk FROM smart_home_entities
         WHERE user_id = $1 ORDER BY display_order, created_at, entity_id`,
        [familyId]
    );
    return (result.rows as EntityRow[]).map((row) => ({
        entityId: row.entity_id,
        domain: domainOf(row.entity_id) as SmartHomeDomain,
        label: row.label,
        room: row.room,
        pinToKiosk: row.pin_to_kiosk,
        displayOrder: row.display_order,
        state: stateOf(familyId, row.entity_id),
    }));
};
