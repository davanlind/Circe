// Cast a Spell in the static demo: no AI and no key here, so a handful of
// scripted answers, over the demo's own pantry, shopping list and to-dos. The
// Cast cards are the real ones, and Cast changes the demo store.
import type {
    CastChatRequest,
    CastChatResponse,
    CastDeviceFailure,
    CastExecuteRequest,
    CastExecuteResult,
    CastPantryItemProposal,
    CastProposal,
    CastSmartHomeItem,
    CastSmartHomeItemProposal,
    CastSmartHomeService,
    MorningBriefing,
    SmartHomeCommand,
} from '@openfamily/shared';
import { demoCommand, demoSnapshot } from './smartHome';
import { addDemoBeach, demoBeaches, demoLookup, demoSuggestions, removeDemoBeach } from './spells';

type Json = Record<string, unknown>;

export interface DemoCastStore {
    pantry: Json[];
    tasks: Json[];
    create: (collection: 'shopping' | 'pantry' | 'appointments' | 'tasks', row: Json) => Json;
    update: (collection: 'pantry' | 'tasks', id: string, patch: Json) => void;
    /** Today's Morning Briefing, as the demo builds it (demo/briefing.ts). */
    briefing?: () => MorningBriefing;
    /** Shared Notes (the Posts page), newest first, and a new one signed by the demo member. */
    posts?: Json[];
    createNote?: (content: string, pinToKiosk: boolean) => Json;
}

// ── Shared Notes ─────────────────────────────────────────────────────────────

const notesAnswer = (said: string, store: DemoCastStore): CastChatResponse | null => {
    if (!/\bnotes?\b|\bpinned\b/.test(said)) return null;
    if (/leave|write|tell|post|pin .* note|note for/.test(said)) {
        const wanted = /pin|kiosk|wall/.test(said);
        return answer('The note is ready to cast. It is signed with your initial.', [{
            id: uid(),
            kind: 'create_note',
            note: { content: 'Sam, the parcel is on the bench.', pinToKiosk: wanted },
        }]);
    }
    const posts = (store.posts ?? []).slice(0, 4);
    if (posts.length === 0) return answer('There are no shared notes yet. They live on the Posts page.', [], ['get_notes']);
    return answer(
        `The latest notes:\n${posts.map((post) => `- **${String(post.author_name)}**: ${String(post.content ?? '(a photo)')}${post.pinned_to_kiosk ? ' (on the Kiosk)' : ''}`).join('\n')}`,
        [],
        ['get_notes'],
    );
};

// ── The morning briefing ─────────────────────────────────────────────────────

const briefingAnswer = (said: string, store: DemoCastStore): CastChatResponse | null => {
    if (!store.briefing || !/briefing|today look|on today|my day/.test(said)) return null;
    const { summary, calendar, tasks, pantry } = store.briefing();
    const lines = [
        ...calendar.events.map((event) => `- ${event.allDay ? 'All day' : event.start.slice(11, 16)}: **${event.title}**`),
        ...tasks.items.map((task) => `- To-do: **${task.title}**${task.overdue ? ' (overdue)' : ''}`),
        ...pantry.items.map((item) => `- Use soon: **${item.name}**`),
    ];
    return answer(`${summary.text}${lines.length > 0 ? `\n\n${lines.join('\n')}` : ''}`, [], ['get_morning_briefing']);
};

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

// ── The make-believe house ───────────────────────────────────────────────────

const deviceCard = (...actions: Array<[entityId: string, service: CastSmartHomeService, set?: { brightnessPct?: number; temperature?: number }]>): CastProposal => {
    const { entities } = demoSnapshot();
    return {
        id: uid(),
        kind: 'smart_home_action',
        items: actions.flatMap(([entityId, service, set], i): CastSmartHomeItemProposal[] => {
            const entity = entities.find((candidate) => candidate.entityId === entityId);
            if (!entity?.state) return [];
            const { state } = entity;
            return [{
                ref: `d${i + 1}`,
                entityId,
                service,
                brightnessPct: set?.brightnessPct ?? null,
                temperature: set?.temperature ?? null,
                expectedState: service === 'switch/toggle' ? state.state : null,
                domain: entity.domain,
                name: entity.label ?? state.name,
                room: entity.room,
                state: state.state,
                dimmable: state.light?.dimmable ?? false,
                climate: state.climate
                    ? { unit: state.climate.unit, target: state.climate.target, min: state.climate.min, max: state.climate.max }
                    : null,
            }];
        }),
    };
};

const houseAnswer = (said: string): CastChatResponse | null => {
    if (/\bunlock\b/.test(said)) {
        return answer('That one opens the house, so read the card before you confirm it.', [deviceCard(['lock.front_door', 'lock/unlock'])], ['get_smart_home_devices']);
    }
    if (/\block\b/.test(said)) return answer('The card is ready. Nothing moves until you confirm it.', [deviceCard(['lock.front_door', 'lock/lock'])], ['get_smart_home_devices']);
    if (/movie/.test(said)) {
        return answer('Popcorn is on you. Cast it and the lounge is ready.', [deviceCard(
            ['scene.movie_night', 'scene/turn_on'],
            ['light.lounge_lamps', 'light/turn_on', { brightnessPct: 20 }],
            ['switch.lounge_tv', 'switch/toggle'],
        )], ['get_smart_home_devices']);
    }
    if (/degrees|cooler|warmer|air ?con|°/.test(said)) {
        return answer('The lounge is at 23.4° now.', [deviceCard(['climate.lounge', 'climate/set_temperature', { temperature: 24 }])], ['get_smart_home_devices']);
    }
    if (!/\blights?\b|\blamps?\b/.test(said)) return null;
    const lit = demoSnapshot().entities.filter(({ domain, state }) => domain === 'light' && state?.state === 'on');
    if (/\boff\b/.test(said) && lit.length > 0) {
        return answer('One tap and they are out.', [deviceCard(
            ...lit.map(({ entityId }): [string, CastSmartHomeService] => [entityId, 'light/turn_off']),
            // Never answers, to show a card where one device did not do it.
            ['light.shed_lamp', 'light/turn_off'],
        )], ['get_smart_home_devices']);
    }
    return answer(
        lit.length === 0
            ? 'Every light in the house is off.'
            : `These are on:\n${lit.map(({ room, label, state }) => `- **${label ?? state!.name}**${room ? ` (${room})` : ''}${state!.light?.brightnessPct ? `, ${state!.light.brightnessPct}%` : ''}`).join('\n')}\n\nShall I turn them off?`,
        [],
        ['get_smart_home_devices'],
    );
};

// ── The beach ────────────────────────────────────────────────────────────────

const beachAnswer = (said: string): CastChatResponse | null => {
    if (!/beach|bay\b/.test(said)) return null;
    if (/remove|forget|delete/.test(said)) {
        const beach = demoBeaches().find((candidate) => said.includes(candidate.name.toLowerCase())) ?? demoBeaches()[0];
        return beach
            ? answer('One tap and it is off the list.', [{ id: uid(), kind: 'remove_favourite_beach', removal: { beachId: beach.id, name: beach.name, region: beach.region } }], ['get_spells_and_beach_day'])
            : answer('There is no favourite beach to remove.');
    }
    if (/save|add|favourite/.test(said)) {
        const place = demoLookup('Sunnyside North').matches[0];
        return answer('I found it on the map, on the Mount Eliza shore. Nobody has told me which way it faces, so pick that on the card.', [{
            id: uid(),
            kind: 'save_favourite_beach',
            beach: {
                name: place.name, region: place.region, latitude: place.latitude, longitude: place.longitude, facingDirection: null,
                popularityTier: 'hidden_gem', vibeNotes: null, location: 'exact',
            },
        }]);
    }
    if (/suggest|quiet|recommend/.test(said)) {
        const { suggestions } = demoSuggestions(nextSaturday());
        return answer(
            `For Saturday, sheltered ones first:\n${suggestions.slice(0, 3).map(({ name, region, outlook }) =>
                `- **${name}** (${region}): ${Math.round(outlook.conditions.day?.tempMaxC ?? 0)}°, wind ${outlook.conditions.day?.windMaxKmh} km/h, ${outlook.crowd}`).join('\n')}\n\nShall I save one of them?`,
            [],
            ['suggest_beaches'],
        );
    }
    return answer('In three days: 29°, a light north-easterly and almost no chance of rain. Mordialloc is the pick, sheltered, with the water at 19°.', [], ['get_spells_and_beach_day']);
};

const commandOf = (item: CastSmartHomeItem): SmartHomeCommand => {
    const { entityId } = item;
    switch (item.service) {
        case 'light/turn_on': return { entityId, action: 'turn_on', ...(item.brightnessPct === null ? {} : { brightnessPct: item.brightnessPct }) };
        case 'light/turn_off': return { entityId, action: 'turn_off' };
        case 'switch/toggle': return { entityId, action: 'toggle' };
        case 'scene/turn_on':
        case 'script/turn_on': return { entityId, action: 'activate' };
        case 'climate/set_temperature': return { entityId, action: 'set_temperature', temperature: item.temperature ?? 22 };
        case 'lock/lock': return { entityId, action: 'lock', confirmed: item.confirmed === true };
        case 'lock/unlock': return { entityId, action: 'unlock', confirmed: item.confirmed === true };
    }
};

const castHouse = async (items: readonly CastSmartHomeItem[]): Promise<CastExecuteResult> => {
    const ids: string[] = [];
    const failed: CastDeviceFailure[] = [];
    for (const item of items) {
        try {
            await demoCommand(commandOf(item));
            ids.push(item.entityId);
        } catch {
            failed.push({ ref: item.ref, reason: 'home_assistant_refused' });
        }
    }
    return { kind: 'smart_home_action', saved: ids.length, ids, pendingApproval: false, ...(failed.length > 0 ? { failed } : {}) };
};

const chat = (body: CastChatRequest, store: DemoCastStore): CastChatResponse => {
    const said = body.messages[body.messages.length - 1]?.text.toLowerCase() ?? '';
    const briefing = briefingAnswer(said, store);
    if (briefing) return briefing;
    const notes = notesAnswer(said, store);
    if (notes) return notes;
    const house = houseAnswer(said);
    if (house) return house;
    const beach = beachAnswer(said);
    if (beach) return beach;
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
    return answer('This is the demo, so my magic is scripted. Try one of the examples: press New Spell to see them again.');
};

const execute = async ({ action }: CastExecuteRequest, store: DemoCastStore): Promise<CastExecuteResult> => {
    if (action.kind === 'smart_home_action') return castHouse(action.items);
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
        case 'save_favourite_beach':
            ids.push(addDemoBeach({ ...action.beach }).id);
            break;
        case 'remove_favourite_beach':
            removeDemoBeach(action.removal.beachId);
            ids.push(action.removal.beachId);
            break;
        case 'create_note':
            if (store.createNote) keep(store.createNote(action.note.content, action.note.pinToKiosk));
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
    if (path === '/api/circe/spells/execute') return { success: true, data: await execute(body as CastExecuteRequest, store) };
    return undefined;
};
