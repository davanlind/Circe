// Cast a Spell: "Cast". Saves what the person confirmed on one card, in one
// transaction, the way the app's own pages would have saved it. Only
// POST /api/circe/spells/execute calls this: the conversation never does.

import type { CastConflict, CastExecuteResult } from '@openfamily/shared';
import type { z } from 'zod';
import type { Transaction } from '../../db';
import type { WsAction, WsEntity } from '../../lib/broadcaster';
import { alreadySaved } from '../../lib/knownBeaches';
import { recordPurchases, type PurchaseInput } from '../../lib/restock';
import { insertBeach, loadBeaches, MAX_BEACHES } from '../../lib/spells';
import { awardTaskPoints, sanitizePoints } from '../../routes/tasks';
import { shoppingCategory } from './proposals';
import { issuesOf, type ExecuteRequestSchema, ExecuteRequestSchema as Schema, type ValidationIssue } from './schemas';

export type ParsedExecuteRequest = z.infer<typeof ExecuteRequestSchema>;
/** What is saved in the database. A device is not: see smartHomeExecute.ts. */
type ParsedAction = Exclude<ParsedExecuteRequest['action'], { kind: 'smart_home_action' }>;

export function parseExecuteRequest(body: unknown):
    | { ok: true; request: ParsedExecuteRequest }
    | { ok: false; issues: ValidationIssue[] } {
    const parsed = Schema.safeParse(body ?? {});
    return parsed.success ? { ok: true, request: parsed.data } : { ok: false, issues: issuesOf(parsed.error) };
}

/** The household changed since the card was made: nothing was saved. */
export class CastConflictError extends Error {
    constructor(readonly conflicts: CastConflict[]) {
        super('cast_conflict');
        this.name = 'CastConflictError';
    }
}

export interface CastActor {
    /** The family (user_id of every row). */
    familyId: string;
    /** Who tapped Cast, for the purchase history. */
    actorId: string | null | undefined;
    /** Their initial, the household's D / M attribution. */
    initial: string | null;
    isParent: boolean;
    /** The family's shopping categories. */
    shoppingCategories: readonly string[];
}

type Notify = (entity: WsEntity, action: WsAction) => void;
type Tx = Pick<Transaction, 'query' | 'afterCommit'>;

/** "Cast by D", under whatever notes there are: a shared entry says who added it. */
const signed = (notes: string | null, initial: string | null): string | null =>
    [notes, initial ? `Cast by ${initial}` : null].filter(Boolean).join('\n') || null;

const result = (kind: ParsedAction['kind'], ids: string[], pendingApproval = false): CastExecuteResult =>
    ({ kind, saved: ids.length, ids, pendingApproval });

const addShopping = async (tx: Tx, action: Extract<ParsedAction, { kind: 'add_shopping_items' }>, actor: CastActor, notify: Notify) => {
    const ids: string[] = [];
    for (const item of action.items) {
        const inserted = await tx.query(
            `INSERT INTO shopping_items (user_id, name, category, quantity, unit, notes)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            // A category renamed since the card was made falls back to one the family has.
            [actor.familyId, item.name, shoppingCategory(item.category, actor.shoppingCategories), item.quantity, item.unit, item.notes],
        );
        ids.push(inserted.rows[0].id as string);
    }
    tx.afterCommit(() => notify('shopping', 'created'));
    return result('add_shopping_items', ids);
};

const updatePantry = async (tx: Tx, action: Extract<ParsedAction, { kind: 'update_pantry' }>, actor: CastActor, notify: Notify) => {
    // Locked first, so a tap on the Pantry page in the meantime is either seen
    // here (a conflict) or waits its turn.
    const targets = action.items.flatMap((item) => (item.pantryItemId ? [item.pantryItemId] : []));
    const held = new Map<string, number | null>();
    if (targets.length > 0) {
        const locked = await tx.query(
            'SELECT id, quantity FROM pantry_items WHERE user_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE',
            [actor.familyId, targets],
        );
        for (const row of locked.rows) held.set(row.id, row.quantity === null ? null : Number(row.quantity));
    }
    const conflicts: CastConflict[] = action.items.flatMap((item): CastConflict[] => {
        if (!item.pantryItemId) return [];
        if (!held.has(item.pantryItemId)) return [{ ref: item.ref, reason: 'pantry_item_missing' }];
        return held.get(item.pantryItemId) !== item.previousQuantity ? [{ ref: item.ref, reason: 'pantry_item_changed' }] : [];
    });
    if (conflicts.length > 0) throw new CastConflictError(conflicts);

    const ids: string[] = [];
    const bought: PurchaseInput[] = [];
    const finished: PurchaseInput[] = [];
    for (const item of action.items) {
        if (!item.pantryItemId) {
            const inserted = await tx.query(
                `INSERT INTO pantry_items (user_id, name, quantity, unit, location, expires_on)
                 VALUES ($1, $2, $3, $4, $5, $6::date) RETURNING id`,
                [actor.familyId, item.name, item.quantity, item.unit, item.location, item.expiresOn],
            );
            ids.push(inserted.rows[0].id as string);
            bought.push({ name: item.name, location: item.location, quantity: item.quantity, unit: item.unit });
            continue;
        }
        // The quantity and the date only: name, unit and place stay the pantry's.
        await tx.query(
            `UPDATE pantry_items SET quantity = $1, expires_on = $2::date, updated_at = CURRENT_TIMESTAMP
             WHERE id = $3 AND user_id = $4`,
            [item.quantity, item.expiresOn, item.pantryItemId, actor.familyId],
        );
        ids.push(item.pantryItemId);
        const before = held.get(item.pantryItemId) ?? null;
        const now = item.quantity as number;
        if (before === null || now === before) continue;
        const entry = { name: item.name, location: item.location, unit: item.unit };
        if (now > before) bought.push({ ...entry, quantity: now - before });
        else if (now === 0) finished.push({ ...entry, quantity: before });
    }
    // Smart Restock learns from it, as it does from the Pantry page.
    await recordPurchases(tx.query, actor.familyId, actor.actorId, 'pantry', bought, { skipIfRecentHours: 12 });
    await recordPurchases(tx.query, actor.familyId, actor.actorId, 'pantry', finished, { event: 'consumed', skipIfRecentHours: 12 });
    tx.afterCommit(() => notify('pantry', action.items.some((item) => !item.pantryItemId) ? 'created' : 'updated'));
    return result('update_pantry', ids);
};

/** The app's default event colour (client/src/design/colorPresets.ts). */
const EVENT_COLOR = '#8E7CE0';

const createEvent = async (tx: Tx, { event }: Extract<ParsedAction, { kind: 'create_calendar_event' }>, actor: CastActor, notify: Notify) => {
    const inserted = await tx.query(
        `INSERT INTO appointments (user_id, title, start_time, end_time, location, notes, color, is_all_day)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [actor.familyId, event.title, event.start, event.end, event.location, signed(event.notes, actor.initial), EVENT_COLOR, event.allDay],
    );
    tx.afterCommit(() => notify('appointments', 'created'));
    return result('create_calendar_event', [inserted.rows[0].id as string]);
};

const createTask = async (tx: Tx, { task }: Extract<ParsedAction, { kind: 'create_task' }>, actor: CastActor, notify: Notify) => {
    const inserted = await tx.query(
        `INSERT INTO tasks (user_id, title, description, due_date, priority) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [actor.familyId, task.title, signed(task.notes, actor.initial), task.dueDate, task.priority],
    );
    tx.afterCommit(() => notify('tasks', 'created'));
    return result('create_task', [inserted.rows[0].id as string]);
};

/** The same rules as PUT /api/tasks/:id: points are paid to a parent's tick, a child's waits for approval. */
const completeTask = async (tx: Tx, { completion }: Extract<ParsedAction, { kind: 'complete_task' }>, actor: CastActor, notify: Notify) => {
    const found = await tx.query(
        'SELECT id, title, is_completed, points, assigned_to FROM tasks WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [completion.taskId, actor.familyId],
    );
    const task = found.rows[0];
    if (!task) throw new CastConflictError([{ ref: null, reason: 'task_missing' }]);
    if (task.is_completed) throw new CastConflictError([{ ref: null, reason: 'task_already_done' }]);

    const points = sanitizePoints(task.points);
    const assigned: string[] = Array.isArray(task.assigned_to) ? task.assigned_to : [];
    const worthPoints = points > 0 && assigned.length > 0;
    const pendingApproval = worthPoints && !actor.isParent;
    await tx.query(
        'UPDATE tasks SET is_completed = true, completed_at = NOW(), pending_approval = $3 WHERE id = $1 AND user_id = $2',
        [task.id, actor.familyId, pendingApproval],
    );
    if (worthPoints && actor.isParent) {
        await awardTaskPoints({ id: task.id, title: task.title, points, assigned_to: assigned }, actor.familyId, tx.query);
    }
    tx.afterCommit(() => {
        notify('tasks', 'updated');
        if (worthPoints) notify('rewards', 'updated');
    });
    return result('complete_task', [task.id as string], pendingApproval);
};

/** Signed by who cast it, as on the Beaches page. */
const saveBeach = async (tx: Tx, { beach }: Extract<ParsedAction, { kind: 'save_favourite_beach' }>, actor: CastActor, notify: Notify) => {
    const saved = await loadBeaches(actor.familyId, undefined, tx.query);
    if (alreadySaved(saved, beach)) throw new CastConflictError([{ ref: null, reason: 'beach_already_saved' }]);
    if (saved.length >= MAX_BEACHES) throw new CastConflictError([{ ref: null, reason: 'too_many_beaches' }]);
    const id = await insertBeach(tx.query, actor.familyId, { ...beach, epaSiteSlug: null, customLink: null }, actor.actorId);
    tx.afterCommit(() => notify('spells', 'updated'));
    return result('save_favourite_beach', [id]);
};

const removeBeach = async (tx: Tx, { removal }: Extract<ParsedAction, { kind: 'remove_favourite_beach' }>, actor: CastActor, notify: Notify) => {
    const removed = await tx.query('DELETE FROM favourite_beaches WHERE id = $1 AND user_id = $2 RETURNING id', [removal.beachId, actor.familyId]);
    if (removed.rows.length === 0) throw new CastConflictError([{ ref: null, reason: 'beach_missing' }]);
    tx.afterCommit(() => notify('spells', 'updated'));
    return result('remove_favourite_beach', [removal.beachId]);
};

/**
 * A Shared Note, as the Posts page would post it: written by whoever tapped
 * Cast (their D / M badge), already seen by them, and pinned to the Kiosk when
 * the card's switch was on.
 */
const createNote = async (tx: Tx, { note }: Extract<ParsedAction, { kind: 'create_note' }>, actor: CastActor, notify: Notify) => {
    if (!actor.actorId) throw new Error('cast_spell: a note needs its author');
    const inserted = await tx.query(
        `INSERT INTO family_posts (user_id, author_user_id, content, pinned_to_kiosk, pinned_at, pinned_by)
         VALUES ($1, $2, $3, $4::boolean, CASE WHEN $4::boolean THEN now() END, CASE WHEN $4::boolean THEN $2::uuid END)
         RETURNING id`,
        [actor.familyId, actor.actorId, note.content, note.pinToKiosk],
    );
    const id = inserted.rows[0].id as string;
    await tx.query(
        'INSERT INTO family_post_seen (post_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [id, actor.actorId],
    );
    tx.afterCommit(() => notify('posts', 'created'));
    return result('create_note', [id]);
};

/**
 * Applies one confirmed card inside `tx`. Throws CastConflictError before
 * writing anything when the household moved on; any other error rolls back too.
 */
export const executeCast = async (tx: Tx, action: ParsedAction, actor: CastActor, notify: Notify): Promise<CastExecuteResult> => {
    switch (action.kind) {
        case 'add_shopping_items': return addShopping(tx, action, actor, notify);
        case 'update_pantry': return updatePantry(tx, action, actor, notify);
        case 'create_calendar_event': return createEvent(tx, action, actor, notify);
        case 'create_task': return createTask(tx, action, actor, notify);
        case 'complete_task': return completeTask(tx, action, actor, notify);
        case 'save_favourite_beach': return saveBeach(tx, action, actor, notify);
        case 'remove_favourite_beach': return removeBeach(tx, action, actor, notify);
        case 'create_note': return createNote(tx, action, actor, notify);
    }
};
