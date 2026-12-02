// Smart Home: what the app sends, checked with Zod before anything is saved or
// any device hears of it. Refused with the path of the field.

import { z } from 'zod';
import type { SmartHomeCommand, SmartHomeEntityUpdate, SmartHomeOrderUpdate } from '@openfamily/shared';
import { domainOf } from './mapper';

export const MAX_ENTITIES = 200;
export const MAX_LABEL = 80;
export const MAX_ROOM = 60;

export const EntityIdSchema = z.string().refine((id) => domainOf(id) !== null, {
    error: 'a Home Assistant entity id of a supported domain, such as light.hallway',
});

/** Blank is the same as none: Home Assistant's own name, or no room. */
const words = (max: number) => z.string().trim().max(max).transform((value) => (value === '' ? null : value)).nullable();

export const EntityUpdateSchema = z.strictObject({
    label: words(MAX_LABEL).optional(),
    room: words(MAX_ROOM).optional(),
    pinToKiosk: z.boolean().optional(),
});

export const OrderSchema = z.strictObject({
    entityIds: z.array(EntityIdSchema).max(MAX_ENTITIES)
        .refine((ids) => new Set(ids).size === ids.length, { error: 'each entity once' }),
});

const entityId = EntityIdSchema;

export const CommandSchema = z.discriminatedUnion('action', [
    z.strictObject({ entityId, action: z.literal('turn_on'), brightnessPct: z.number().int().min(1).max(100).optional() }),
    z.strictObject({ entityId, action: z.literal('turn_off') }),
    z.strictObject({ entityId, action: z.literal('toggle') }),
    z.strictObject({ entityId, action: z.literal('activate') }),
    z.strictObject({ entityId, action: z.literal('set_temperature'), temperature: z.number().min(-50).max(150) }),
    z.strictObject({ entityId, action: z.literal('lock'), confirmed: z.boolean().optional() }),
    z.strictObject({ entityId, action: z.literal('unlock'), confirmed: z.boolean().optional() }),
]);

// The Zod types and the shared wire types must stay the same contract.
type Assert<T extends true> = T;
export type CommandContractHolds = Assert<z.infer<typeof CommandSchema> extends SmartHomeCommand ? true : false>;
export type CommandContractHoldsBack = Assert<SmartHomeCommand['action'] extends z.infer<typeof CommandSchema>['action'] ? true : false>;
export type UpdateContractHolds = Assert<z.infer<typeof EntityUpdateSchema> extends SmartHomeEntityUpdate ? true : false>;
export type OrderContractHolds = Assert<z.infer<typeof OrderSchema> extends SmartHomeOrderUpdate ? true : false>;
