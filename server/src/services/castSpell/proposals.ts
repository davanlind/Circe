// Cast a Spell, the write tools: each one turns what Gemini asked for into a
// proposal the person can read, edit and confirm. Nothing here writes: the
// household's rows are only read, to name the right pantry item or to-do and
// to say what is already on the shopping list. Saving is execute.ts, called by
// a separate request once the person taps Cast.

import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type {
    CastPantryItemProposal,
    CastPantryLocation,
    CastProposal,
    CastShoppingItemProposal,
    CastTaskPriority,
    CastWriteTool,
} from '@openfamily/shared';
import { itemSimilarity, SAME_ITEM_THRESHOLD } from '../../lib/itemNames';
import { addDays } from '../../lib/timeZone';
import { measureOf } from '../receiptScanner/units';
import { proposeRemoveBeach, proposeSaveBeach } from './beaches';
import { proposeCreateNote } from './notes';
import { loadPantry, numberOrNull, type CastContext, type PantryRow, type TaskRow } from './readTools';
import { PANTRY_LOCATIONS, TOOLS } from './schemas';
import type {
    AddShoppingArgs,
    CompleteTaskArgs,
    CreateEventArgs,
    CreateNoteArgs,
    CreateTaskArgs,
    RemoveBeachArgs,
    SaveBeachArgs,
    SmartHomeActionArgs,
    UpdatePantryArgs,
} from './schemas';
import { proposeSmartHome } from './smartHome';

export type ProposalOutcome =
    | { ok: true; proposal: CastProposal; /** Told to Gemini with the card. */ note?: string }
    /** Goes back to Gemini, which asks the person or tries again. */
    | { ok: false; error: string; details?: Record<string, unknown> };

const round2 = (value: number): number => Math.round(value * 100) / 100;

// ─── Shopping ────────────────────────────────────────────────────────────────

/** The family's own spelling of a category, its food category when the model made one up, or its first. */
export const shoppingCategory = (wanted: string | undefined, categories: readonly string[]): string => {
    const exact = wanted && categories.find((category) => category.toLowerCase() === wanted.toLowerCase());
    if (exact) return exact;
    return categories.find((category) => /aliment|grocer|food/i.test(category)) ?? categories[0] ?? 'Autre';
};

const addShopping = async (
    args: z.infer<typeof AddShoppingArgs>,
    context: CastContext,
    categories: readonly string[],
): Promise<ProposalOutcome> => {
    const waiting = (await context.read(
        'SELECT name FROM shopping_items WHERE user_id = $1 AND is_checked = false LIMIT 500',
        [context.familyId],
    )).rows as Array<{ name: string }>;
    const items: CastShoppingItemProposal[] = args.items.map((item, index) => ({
        ref: `s${index + 1}`,
        name: item.name,
        quantity: item.quantity && item.quantity > 0 ? round2(item.quantity) : null,
        unit: item.unit ?? null,
        category: shoppingCategory(item.category, categories),
        notes: item.notes ?? null,
        alreadyOnList: waiting.some((row) => itemSimilarity(row.name, item.name) >= 0.9),
    }));
    const doubles = items.filter((item) => item.alreadyOnList).map((item) => item.name);
    return {
        ok: true,
        proposal: { id: randomUUID(), kind: 'add_shopping_items', items },
        ...(doubles.length > 0 ? { note: `Already on the list, so unticked on the card: ${doubles.join(', ')}.` } : {}),
    };
};

// ─── Pantry ──────────────────────────────────────────────────────────────────

const findPantryRow = (name: string, id: string | undefined, rows: readonly PantryRow[]): PantryRow | null => {
    if (id) return rows.find((row) => row.id === id) ?? null;
    let best: PantryRow | null = null;
    let bestScore = SAME_ITEM_THRESHOLD;
    for (const row of rows) {
        const score = itemSimilarity(row.name, name);
        // Of two batches of one product, the first listed goes first: the soonest to expire.
        if (score > bestScore || (score === bestScore && best === null)) {
            best = row;
            bestScore = score;
        }
    }
    return best;
};

/** A quantity in the unit of a pantry row: "500 g" of an item kept in kg is 0.5. Null when they do not mix. */
const inUnitOf = (quantity: number, unit: string | undefined, rowUnit: string | null): number | null => {
    const same = (unit ?? '').trim().toLowerCase() === (rowUnit ?? '').trim().toLowerCase();
    if (same) return quantity;
    const from = measureOf(unit);
    const to = measureOf(rowUnit);
    // "use 1" of "3 tins": a count goes onto a row counted in a word of its own.
    if (from?.kind === 'count' && !to) return quantity;
    if (!from || !to || from.kind !== to.kind) return null;
    return (quantity * from.factor) / to.factor;
};

/** What "running low" leaves when nobody said how much: one of a few, a quarter of a weight or volume. */
export const lowQuantity = (held: number | null, unit: string | null): number => {
    if (held === null || held <= 0) return held ?? 1;
    const measure = measureOf(unit);
    return measure && measure.kind !== 'count' ? round2(held * 0.25) : Math.min(1, held);
};

const updatePantry = async (args: z.infer<typeof UpdatePantryArgs>, context: CastContext): Promise<ProposalOutcome> => {
    const rows = await loadPantry(context);
    const items: CastPantryItemProposal[] = [];
    const missing: Array<Record<string, unknown>> = [];
    const taken = new Set<string>();

    args.items.forEach((item, index) => {
        const ref = `p${index + 1}`;
        const row = findPantryRow(item.name, item.pantry_item_id, rows.filter((candidate) => !taken.has(candidate.id)));
        const held = row ? numberOrNull(row.quantity) : null;

        const update = (quantity: number, reason: CastPantryItemProposal['reason']) => {
            taken.add(row!.id);
            items.push({
                ref,
                change: 'update',
                pantryItemId: row!.id,
                name: row!.name,
                quantity: round2(Math.max(0, quantity)),
                unit: row!.unit,
                location: (PANTRY_LOCATIONS as readonly string[]).includes(row!.location) ? row!.location as CastPantryLocation : 'other',
                // More of something keeps the earlier of the two dates: it is eaten first.
                expiresOn: reason !== 'restocked' ? row!.expires_on
                    : held !== null && held > 0 && row!.expires_on && item.expires_on
                        ? (row!.expires_on < item.expires_on ? row!.expires_on : item.expires_on)
                        : item.expires_on ?? (held !== null && held > 0 ? row!.expires_on : null),
                previousQuantity: held,
                reason,
            });
        };

        if (item.action === 'add') {
            const quantity = item.quantity && item.quantity > 0 ? item.quantity : 1;
            const more = row ? inUnitOf(quantity, item.unit, row.unit) : null;
            if (row && more !== null) return update((held ?? 0) + more, 'restocked');
            items.push({
                ref,
                change: 'add',
                pantryItemId: null,
                name: item.name,
                quantity: round2(quantity),
                unit: item.unit ?? null,
                location: item.location ?? 'cupboard',
                expiresOn: item.expires_on ?? null,
                previousQuantity: null,
                reason: 'new',
            });
            return undefined;
        }

        if (!row) {
            missing.push({
                name: item.name,
                closest: rows
                    .map((candidate) => ({ id: candidate.id, name: candidate.name, score: itemSimilarity(candidate.name, item.name) }))
                    .filter((candidate) => candidate.score >= 0.35)
                    .sort((a, b) => b.score - a.score)
                    .slice(0, 3)
                    .map(({ id, name }) => ({ id, name })),
            });
            return undefined;
        }
        if (item.action === 'use_up') return update(0, 'used_up');

        const said = item.quantity === undefined ? null : inUnitOf(item.quantity, item.unit, row.unit);
        if (item.action === 'low') return update(said ?? lowQuantity(held, row.unit), 'low');
        // "use": an amount that cannot be taken off (an unknown stock, or grams
        // of an item counted in packs) is running low, which the card can correct.
        if (held === null || (item.quantity !== undefined && said === null)) return update(lowQuantity(held, row.unit), 'low');
        const left = held - (said ?? 1);
        return update(left, left <= 0 ? 'used_up' : 'used');
    });

    if (items.length === 0) {
        return { ok: false, error: 'not_in_pantry', details: { missing } };
    }
    return {
        ok: true,
        proposal: { id: randomUUID(), kind: 'update_pantry', items },
        ...(missing.length > 0 ? { note: `Left out, not found in the pantry: ${JSON.stringify(missing)}` } : {}),
    };
};

// ─── Calendar ────────────────────────────────────────────────────────────────

/** One hour later on the wall clock. */
const anHourLater = (start: string): string => {
    const minutes = Number(start.slice(11, 13)) * 60 + Number(start.slice(14, 16)) + 60;
    const day = minutes >= 1440 ? addDays(start.slice(0, 10), 1) : start.slice(0, 10);
    const rest = minutes % 1440;
    return `${day}T${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}`;
};

const createEvent = (args: z.infer<typeof CreateEventArgs>): ProposalOutcome => {
    const allDay = args.all_day === true;
    return {
        ok: true,
        proposal: {
            id: randomUUID(),
            kind: 'create_calendar_event',
            event: {
                title: args.title,
                // An all-day event spans 00:00 to 23:59, as the Calendar stores it.
                start: allDay ? `${args.start.slice(0, 10)}T00:00` : args.start,
                end: allDay ? `${(args.end ?? args.start).slice(0, 10)}T23:59` : args.end ?? anHourLater(args.start),
                allDay,
                location: args.location ?? null,
                notes: args.notes ?? null,
            },
        },
    };
};

// ─── Tasks ───────────────────────────────────────────────────────────────────

const PRIORITY: Record<'high' | 'medium' | 'low', CastTaskPriority> = { high: 'Haute', medium: 'Moyenne', low: 'Basse' };

const createTask = (args: z.infer<typeof CreateTaskArgs>): ProposalOutcome => ({
    ok: true,
    proposal: {
        id: randomUUID(),
        kind: 'create_task',
        task: {
            title: args.title,
            dueDate: args.due_date ?? null,
            priority: args.priority ? PRIORITY[args.priority] : null,
            notes: args.notes ?? null,
        },
    },
});

const completeTask = async (args: z.infer<typeof CompleteTaskArgs>, context: CastContext): Promise<ProposalOutcome> => {
    const pending = (await context.read(
        `SELECT id, title, to_char(due_date, 'YYYY-MM-DD') AS due_day, is_completed FROM tasks
         WHERE user_id = $1 AND is_completed = false ORDER BY due_date ASC NULLS LAST, created_at DESC LIMIT 300`,
        [context.familyId],
    )).rows as TaskRow[];
    const card = (task: TaskRow): ProposalOutcome => ({
        ok: true,
        proposal: { id: randomUUID(), kind: 'complete_task', completion: { taskId: task.id, title: task.title, dueDate: task.due_day } },
    });

    if (args.task_id) {
        const task = pending.find((row) => row.id === args.task_id);
        return task ? card(task) : { ok: false, error: 'no_pending_task_with_this_id' };
    }
    const title = args.title!.trim().toLowerCase();
    const exact = pending.filter((row) => row.title.trim().toLowerCase() === title);
    if (exact.length > 0) return card(exact[0]);
    const scored = pending
        .map((task) => ({ task, score: task.title.toLowerCase().includes(title) ? 0.9 : itemSimilarity(task.title, args.title!) }))
        .filter((entry) => entry.score >= 0.5)
        .sort((a, b) => b.score - a.score);
    // One clear match, or the choice is the person's.
    if (scored.length > 0 && scored[0].score >= SAME_ITEM_THRESHOLD && (scored.length === 1 || scored[0].score - scored[1].score >= 0.1)) {
        return card(scored[0].task);
    }
    return {
        ok: false,
        error: scored.length > 0 ? 'several_tasks_match' : 'no_task_matches',
        details: { candidates: scored.slice(0, 5).map(({ task }) => ({ id: task.id, title: task.title, due: task.due_day })) },
    };
};

/** Turns a write tool's checked arguments into a card. Reads only. */
export const buildProposal = async (
    name: CastWriteTool,
    args: unknown,
    context: CastContext,
    shoppingCategories: readonly string[],
): Promise<ProposalOutcome> => {
    const checked = TOOLS[name].args.parse(args);
    switch (name) {
        case 'propose_add_shopping_items': return addShopping(checked as z.infer<typeof AddShoppingArgs>, context, shoppingCategories);
        case 'propose_update_pantry': return updatePantry(checked as z.infer<typeof UpdatePantryArgs>, context);
        case 'propose_create_calendar_event': return createEvent(checked as z.infer<typeof CreateEventArgs>);
        case 'propose_create_task': return createTask(checked as z.infer<typeof CreateTaskArgs>);
        case 'propose_complete_task': return completeTask(checked as z.infer<typeof CompleteTaskArgs>, context);
        case 'propose_save_favourite_beach': return proposeSaveBeach(checked as z.infer<typeof SaveBeachArgs>, context);
        case 'propose_remove_favourite_beach': return proposeRemoveBeach(checked as z.infer<typeof RemoveBeachArgs>, context);
        case 'propose_smart_home_action': return proposeSmartHome(checked as z.infer<typeof SmartHomeActionArgs>, context);
        case 'propose_create_note': return proposeCreateNote(checked as z.infer<typeof CreateNoteArgs>);
    }
};
