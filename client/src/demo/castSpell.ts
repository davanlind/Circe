// Cast a Spell in the static demo: no AI and no key here, so a handful of
// scripted answers, over the demo's own pantry, shopping list and to-dos. The
// Cast cards are the real ones, and Cast changes the demo store.
import type {
    CastChatRequest,
    CastChatResponse,
    CastExecuteRequest,
    CastExecuteResult,
    CastPantryItemProposal,
    CastProposal,
} from '@openfamily/shared';

type Json = Record<string, unknown>;

export interface DemoCastStore {
    pantry: Json[];
    tasks: Json[];
    create: (collection: 'shopping' | 'pantry' | 'appointments' | 'tasks', row: Json) => Json;
    update: (collection: 'pantry' | 'tasks', id: string, patch: Json) => void;
}

const uid = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `id-${Math.random().toString(36).slice(2)}`);

const dayOf = (date: Date): string =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const nextSaturday = (): string => {
    const date = new Date();
    date.setDate(date.getDate() + (((6 - date.getDay() + 7) % 7) || 7));
    return dayOf(date);
};

const answer = (reply: string, proposals: CastProposal[] = [], toolsUsed: CastChatResponse['toolsUsed'] = []): CastChatResponse => ({
    reply, proposals, toolsUsed, model: 'demo', fallbackUsed: false, sources: [],
});

const missingForCurry = (): CastProposal => ({
    id: uid(),
    kind: 'add_shopping_items',
    items: [
        { ref: 's1', name: 'Thickened cream', quantity: 300, unit: 'ml', category: 'Alimentation', notes: 'Butter chicken', alreadyOnList: false },
        { ref: 's2', name: 'Tomato passata', quantity: 400, unit: 'g', category: 'Alimentation', notes: 'Butter chicken', alreadyOnList: false },
        { ref: 's3', name: 'Garam masala', quantity: null, unit: null, category: 'Alimentation', notes: 'Butter chicken', alreadyOnList: false },
        { ref: 's4', name: 'Milk', quantity: 2, unit: 'L', category: 'Alimentation', notes: null, alreadyOnList: true },
    ],
});

const pantryCard = (store: DemoCastStore): CastProposal | null => {
    const rows = store.pantry.slice(0, 2);
    if (rows.length === 0) return null;
    return {
        id: uid(),
        kind: 'update_pantry',
        items: [
            ...rows.map((row, i): CastPantryItemProposal => {
                const held = row.quantity === null || row.quantity === undefined ? null : Number(row.quantity);
                return {
                    ref: `p${i + 1}`,
                    change: 'update',
                    pantryItemId: String(row.id),
                    name: String(row.name),
                    quantity: i === 0 ? 0 : 1,
                    unit: (row.unit as string | null) ?? null,
                    location: (row.location as CastPantryItemProposal['location']) ?? 'cupboard',
                    expiresOn: (row.expires_on as string | null) ?? null,
                    previousQuantity: held,
                    reason: i === 0 ? 'used_up' : 'low',
                };
            }),
            { ref: 'p3', change: 'add', pantryItemId: null, name: 'Butter', quantity: 1, unit: null, location: 'fridge', expiresOn: null, previousQuantity: null, reason: 'new' },
        ],
    };
};

const chat = (body: CastChatRequest, store: DemoCastStore): CastChatResponse => {
    const said = body.messages[body.messages.length - 1]?.text.toLowerCase() ?? '';
    if (/butter chicken/.test(said)) {
        return answer(
            'You already have **chicken thighs**, rice, onions and garlic. For a butter chicken for four you are still missing:\n- Thickened cream, 300 ml\n- Tomato passata, 400 g\n- Garam masala\n\nShall I put those on the shopping list, or would you like to change anything first?',
            [],
            ['get_recipes', 'get_pantry_items'],
        );
    }
    if (/yes|shopping list|missing|card/.test(said)) return answer('Here they are, ready to cast. Milk was already on the list, so I left it unticked.', [missingForCurry()], ['get_shopping_list']);
    if (/saturday|dinner|calendar|event/.test(said)) {
        const day = nextSaturday();
        return answer('A fine evening for it. The card is ready to cast.', [{
            id: uid(),
            kind: 'create_calendar_event',
            event: { title: 'Dinner with friends', start: `${day}T19:00`, end: `${day}T21:00`, allDay: false, location: null, notes: null },
        }], ['get_calendar_events']);
    }
    if (/used|finished|pantry|use up|low/.test(said)) {
        const card = pantryCard(store);
        return answer('This is what I would change in the pantry.', card ? [card] : [], ['get_pantry_items']);
    }
    if (/done|tick|complete/.test(said)) {
        const task = store.tasks.find((row) => !row.is_completed);
        return task
            ? answer('Well done. One tap and it is off the list.', [{ id: uid(), kind: 'complete_task', completion: { taskId: String(task.id), title: String(task.title), dueDate: null } }], ['get_tasks'])
            : answer('Nothing is left to tick off.', [], ['get_tasks']);
    }
    if (/remind|to-do|todo|task/.test(said)) {
        return answer('The card is ready to cast.', [{ id: uid(), kind: 'create_task', task: { title: 'Water the garden', dueDate: nextSaturday(), priority: 'Moyenne', notes: null } }]);
    }
    if (/beach/.test(said)) return answer('In three days: 29°, a light north-easterly and almost no chance of rain. Half Moon Bay is the pick, sheltered and not too busy.', [], ['get_spells_and_beach_day']);
    return answer('This is the demo, so my magic is scripted. Try one of the examples: press New Spell to see them again.');
};

const execute = ({ action }: CastExecuteRequest, store: DemoCastStore): CastExecuteResult => {
    const ids: string[] = [];
    const keep = (row: Json) => ids.push(String(row.id));
    switch (action.kind) {
        case 'add_shopping_items':
            action.items.forEach(({ name, quantity, unit, category, notes }) => keep(store.create('shopping', { name, quantity, unit, category, notes, is_checked: false })));
            break;
        case 'update_pantry':
            action.items.forEach((item) => {
                if (item.pantryItemId) {
                    store.update('pantry', item.pantryItemId, { quantity: item.quantity, expires_on: item.expiresOn });
                    ids.push(item.pantryItemId);
                } else keep(store.create('pantry', { name: item.name, quantity: item.quantity, unit: item.unit, location: item.location, expires_on: item.expiresOn }));
            });
            break;
        case 'create_calendar_event':
            keep(store.create('appointments', {
                title: action.event.title, start_time: `${action.event.start}:00`, end_time: action.event.end ? `${action.event.end}:00` : null,
                is_all_day: action.event.allDay, location: action.event.location, notes: action.event.notes, color: '#8E7CE0', recurrence_frequency: 'none', family_members: [],
            }));
            break;
        case 'create_task':
            keep(store.create('tasks', { title: action.task.title, description: action.task.notes, due_date: action.task.dueDate, priority: action.task.priority, is_completed: false, assigned_to: [], points: 0 }));
            break;
        case 'complete_task':
            store.update('tasks', action.completion.taskId, { is_completed: true, completed_at: new Date().toISOString() });
            ids.push(action.completion.taskId);
            break;
    }
    return { kind: action.kind, saved: ids.length, ids, pendingApproval: false };
};

/** /api/circe/spells/chat and /execute. Undefined for anything else. */
export const demoCastSpell = async (method: string, path: string, body: unknown, store: DemoCastStore): Promise<unknown> => {
    if (method !== 'POST') return undefined;
    if (path === '/api/circe/spells/chat') {
        // Long enough to see Circe think.
        await new Promise((resolve) => { window.setTimeout(resolve, 900); });
        return { success: true, data: chat(body as CastChatRequest, store) };
    }
    if (path === '/api/circe/spells/execute') return { success: true, data: execute(body as CastExecuteRequest, store) };
    return undefined;
};
