// Cast a Spell: every shape that crosses a boundary, checked with Zod.
//
//   1. What Gemini sends when it calls a tool (never trusted: a model can
//      invent a field, a date or an id). Lenient about blanks, strict about
//      meaning, and what is wrong goes back to the model so it can correct it.
//   2. What the app sends to /chat and /execute. Strict: refused with the path
//      of the field.
//
// The function declarations sent to Gemini are written beside each schema, in
// the OpenAPI subset generateContent takes.

import { z } from 'zod';
import type {
    BeachPopularityTier,
    CastAction,
    CastChatRequest,
    CastExecuteRequest,
    CastReadTool,
    CastSmartHomeService,
    CastWriteTool,
    CompassPoint,
} from '@openfamily/shared';
import { COMPASS_POINTS, POPULARITY_TIERS } from '../../lib/beachDay';
import { isDay } from '../ai/receipt';
import { domainOf, SMART_HOME_DOMAINS } from '../smartHome/mapper';
import { EntityIdSchema } from '../smartHome/schemas';

export const READ_TOOLS = [
    'get_pantry_items',
    'get_shopping_list',
    'get_recipes',
    'get_calendar_events',
    'get_tasks',
    'get_spells_and_beach_day',
    'suggest_beaches',
    'get_smart_home_devices',
    'get_morning_briefing',
    'get_notes',
] as const satisfies readonly CastReadTool[];

export const WRITE_TOOLS = [
    'propose_add_shopping_items',
    'propose_update_pantry',
    'propose_create_calendar_event',
    'propose_create_task',
    'propose_complete_task',
    'propose_save_favourite_beach',
    'propose_remove_favourite_beach',
    'propose_smart_home_action',
    'propose_create_note',
] as const satisfies readonly CastWriteTool[];

export type ToolName = CastReadTool | CastWriteTool;

export const isReadTool = (name: string): name is CastReadTool => (READ_TOOLS as readonly string[]).includes(name);
export const isWriteTool = (name: string): name is CastWriteTool => (WRITE_TOOLS as readonly string[]).includes(name);

/** The tools that see or use the family's devices: not for API tokens. */
export const isSmartHomeTool = (name: string): boolean => name === 'get_smart_home_devices' || name === 'propose_smart_home_action';

export const MAX_ITEMS_PER_CARD = 50;
export const MAX_DEVICES_PER_CARD = 20;
export const MAX_CALENDAR_DAYS = 92;
export const PANTRY_LOCATIONS = ['fridge', 'freezer', 'cupboard', 'other'] as const;
export const TASK_PRIORITIES = ['Haute', 'Moyenne', 'Basse'] as const;
export const ACTION_KINDS = ['add_shopping_items', 'update_pantry', 'create_calendar_event', 'create_task', 'complete_task', 'save_favourite_beach', 'remove_favourite_beach', 'smart_home_action', 'create_note'] as const;
/** A Shared Note from Cast a Spell: short enough to read on the Kiosk. */
export const MAX_NOTE_LENGTH = 1000;

/** Every Home Assistant service Circe may cast. */
export const SMART_HOME_SERVICES = [
    'light/turn_on',
    'light/turn_off',
    'switch/toggle',
    'scene/turn_on',
    'script/turn_on',
    'climate/set_temperature',
    'lock/lock',
    'lock/unlock',
] as const satisfies readonly CastSmartHomeService[];

export const isLockService = (service: CastSmartHomeService): boolean => service === 'lock/lock' || service === 'lock/unlock';

// ─── Building blocks ─────────────────────────────────────────────────────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = z.string().regex(UUID, { error: 'an id, as given by the tool that listed it' });

const text = (max: number) => z.string().trim().min(1).max(max);
const day = z.string().trim().refine(isDay, { error: 'a day, as YYYY-MM-DD' });
const amount = z.number().min(0).max(99_999);
/** A number, also when the model wrote it between quotes. */
const looseAmount = z.preprocess(
    (value) => (typeof value === 'string' && /^\d+(?:[.,]\d+)?$/.test(value.trim()) ? Number(value.trim().replace(',', '.')) : value),
    amount,
);

const LOCAL_TIME = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d$/;
export const isLocalTime = (value: string): boolean => {
    const match = LOCAL_TIME.exec(value);
    return match !== null && isDay(match[1]);
};
/** Wall-clock time at home. An offset or a Z is refused: converting it silently would move the event. */
const localTime = z.string().trim()
    .transform((value) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00` : value.replace(' ', 'T').replace(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}):\d{2}(?:\.\d+)?$/, '$1')))
    .refine(isLocalTime, { error: 'a local date and time with no offset, as YYYY-MM-DDTHH:mm' });

/** A service only goes to a device of its own kind: no lock/unlock on a light, no light/turn_on on a script. */
const fitsDevice = (service: CastSmartHomeService, entityId: string): boolean => domainOf(entityId) === service.split('/')[0];
/** One tap moves one lock and nothing else, so nobody unlocks a door while looking at a list of lamps. */
const locksStandAlone = (services: readonly CastSmartHomeService[]): boolean => services.length === 1 || !services.some(isLockService);
const eachOnce = (ids: readonly string[]): boolean => new Set(ids).size === ids.length;

/** true or false, also when the model wrote it between quotes. */
const looseBoolean = z.preprocess(
    (value) => (value === 'true' ? true : value === 'false' ? false : value),
    z.boolean(),
);

const brightness = z.number().int().min(1).max(100);
const temperature = z.number().min(-50).max(150);
/** A number, also when the model wrote it between quotes. */
const loose = <T extends z.ZodType>(schema: T) => z.preprocess(
    (value) => (typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value),
    schema,
);

const compassPoint = z.enum(COMPASS_POINTS as readonly [CompassPoint, ...CompassPoint[]]);
const popularityTier = z.enum(POPULARITY_TIERS as readonly [BeachPopularityTier, ...BeachPopularityTier[]]);
const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
const wholePlace = { error: 'latitude and longitude go together', path: ['longitude'] };

const endsAfterStart = { error: 'the end must be after the start', path: ['end'] };

/** A model fills optional fields with "" or null: the same as leaving them out. */
export const withoutBlanks = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(withoutBlanks);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== null && entry !== undefined && !(typeof entry === 'string' && entry.trim() === ''))
        .map(([key, entry]) => [key, withoutBlanks(entry)]));
};

// ─── Tools: what Gemini may call ─────────────────────────────────────────────

type ParameterSchema = Record<string, unknown>;

interface ToolDefinition {
    description: string;
    args: z.ZodType;
    parameters: ParameterSchema | null;
}

const STR = (description: string): ParameterSchema => ({ type: 'STRING', description });
const NUM = (description: string): ParameterSchema => ({ type: 'NUMBER', description });
const OBJ = (properties: Record<string, ParameterSchema>, required: string[] = []): ParameterSchema =>
    ({ type: 'OBJECT', properties, ...(required.length > 0 ? { required } : {}) });

export const PantryArgs = z.object({
    query: text(100).optional(),
    location: z.enum(PANTRY_LOCATIONS).optional(),
    expiring_within_days: z.preprocess((v) => (typeof v === 'string' ? Number(v) : v), z.number().int().min(0).max(365)).optional(),
});
export const ShoppingArgs = z.object({ include_checked: z.boolean().optional() });
export const RecipeArgs = z.object({ query: text(100).optional() });
export const CalendarArgs = z.object({ start_date: day, end_date: day })
    .refine((range) => range.end_date >= range.start_date, { error: 'end_date must not be before start_date', path: ['end_date'] });
export const TaskArgs = z.object({ status: z.enum(['pending', 'completed', 'all']).optional() });
export const SpellArgs = z.object({});

export const AddShoppingArgs = z.object({
    items: z.array(z.object({
        name: text(255),
        quantity: looseAmount.optional(),
        unit: text(50).optional(),
        category: text(50).optional(),
        notes: text(200).optional(),
    })).min(1).max(MAX_ITEMS_PER_CARD),
});

export const UpdatePantryArgs = z.object({
    items: z.array(z.object({
        action: z.enum(['add', 'use', 'use_up', 'low']),
        name: text(255),
        pantry_item_id: uuid.optional(),
        quantity: looseAmount.optional(),
        unit: text(50).optional(),
        location: z.enum(PANTRY_LOCATIONS).optional(),
        expires_on: day.optional(),
    })).min(1).max(MAX_ITEMS_PER_CARD),
});

export const CreateEventArgs = z.object({
    title: text(255),
    start: localTime,
    end: localTime.optional(),
    all_day: z.boolean().optional(),
    location: text(255).optional(),
    notes: text(2000).optional(),
}).refine((event) => !event.end || (event.all_day ? event.end.slice(0, 10) >= event.start.slice(0, 10) : event.end > event.start), endsAfterStart);

export const CreateTaskArgs = z.object({
    title: text(255),
    due_date: day.optional(),
    priority: z.enum(['high', 'medium', 'low']).optional(),
    notes: text(2000).optional(),
});

export const CompleteTaskArgs = z.object({
    task_id: uuid.optional(),
    title: text(255).optional(),
}).refine((task) => Boolean(task.task_id || task.title), { error: 'task_id or title is required', path: ['title'] });

export const SuggestBeachesArgs = z.object({
    vibe: text(300).optional(),
    date: day.optional(),
});

export const SaveBeachArgs = z.object({
    name: text(120),
    region: text(120).optional(),
    facing_direction: compassPoint.optional(),
    popularity_tier: popularityTier.optional(),
    vibe_notes: text(500).optional(),
    latitude: loose(latitude).optional(),
    longitude: loose(longitude).optional(),
}).refine((beach) => (beach.latitude === undefined) === (beach.longitude === undefined), wholePlace);

export const RemoveBeachArgs = z.object({
    beach_id: uuid.optional(),
    name: text(120).optional(),
}).refine((beach) => Boolean(beach.beach_id || beach.name), { error: 'beach_id or name is required', path: ['name'] });

export const SmartHomeArgs = z.object({
    query: text(100).optional(),
    room: text(60).optional(),
    kind: z.enum(SMART_HOME_DOMAINS as [string, ...string[]]).optional(),
});

export const SmartHomeActionArgs = z.object({
    actions: z.array(z.object({
        service: z.enum(SMART_HOME_SERVICES),
        entity_id: EntityIdSchema,
        brightness_pct: loose(brightness).optional(),
        temperature: loose(temperature).optional(),
    })
        .refine((action) => fitsDevice(action.service, action.entity_id), { error: 'this service is not for this kind of device', path: ['service'] })
        .refine((action) => action.brightness_pct === undefined || action.service === 'light/turn_on', { error: 'only with light/turn_on', path: ['brightness_pct'] })
        .refine((action) => (action.temperature !== undefined) === (action.service === 'climate/set_temperature'), {
            error: 'needed with climate/set_temperature, and only there',
            path: ['temperature'],
        }))
        .min(1).max(MAX_DEVICES_PER_CARD)
        .refine((actions) => eachOnce(actions.map((action) => action.entity_id)), { error: 'each device once' })
        .refine((actions) => locksStandAlone(actions.map((action) => action.service)), {
            error: 'a lock goes alone: call this tool once per lock, and once more for the other devices',
        }),
});

export const NotesArgs = z.object({
    query: text(100).optional(),
    pinned_only: looseBoolean.optional(),
});

export const CreateNoteArgs = z.object({
    content: text(MAX_NOTE_LENGTH),
    pin_to_kiosk: looseBoolean.optional(),
});

export const TOOLS: Readonly<Record<ToolName, ToolDefinition>> = {
    get_pantry_items: {
        description: 'What the household has at home: name, quantity, unit, where it is kept and its use-by date. Call it without arguments to see everything.',
        args: PantryArgs,
        parameters: OBJ({
            query: STR('Only items whose name looks like this, for example "chicken".'),
            location: { type: 'STRING', enum: [...PANTRY_LOCATIONS], description: 'Only this place.' },
            expiring_within_days: { type: 'INTEGER', description: 'Only items whose use-by date is at most this many days away (or already past).' },
        }),
    },
    get_shopping_list: {
        description: 'What is on the shopping list now.',
        args: ShoppingArgs,
        parameters: OBJ({ include_checked: { type: 'BOOLEAN', description: 'Also the items already ticked off.' } }),
    },
    get_recipes: {
        description: 'The household\'s saved recipes with their ingredients. With a query, the matching recipes also come with their steps.',
        args: RecipeArgs,
        parameters: OBJ({ query: STR('A dish or an ingredient, for example "butter chicken".') }),
    },
    get_calendar_events: {
        description: `The family calendar between two days, both included (at most ${MAX_CALENDAR_DAYS} days), repeating events and birthdays too.`,
        args: CalendarArgs,
        parameters: OBJ({ start_date: STR('First day, YYYY-MM-DD.'), end_date: STR('Last day, YYYY-MM-DD.') }, ['start_date', 'end_date']),
    },
    get_tasks: {
        description: 'The household to-dos, with their ids.',
        args: TaskArgs,
        parameters: OBJ({ status: { type: 'STRING', enum: ['pending', 'completed', 'all'], description: 'Pending by default.' } }),
    },
    get_spells_and_beach_day: {
        description: 'The household\'s Circe Spells (weather and pantry rules) with what each sees right now, the Next Good Beach Day, and every favourite beach ranked by its shelter from its own local wind, with the live weather, waves and water temperature there, both now and on that day.',
        args: SpellArgs,
        // Gemini wants no empty OBJECT: a tool without arguments has no parameters.
        parameters: null,
    },
    suggest_beaches: {
        description: 'Three or four real Victorian beaches the household has not saved yet, each with the live-checked weather, wind shelter, waves and crowd for the day, and how their saved favourites compare that day.',
        args: SuggestBeachesArgs,
        parameters: OBJ({
            vibe: STR('What they feel like, in a few words, for example "quiet, shallow water for a toddler".'),
            date: STR('The day they would go, YYYY-MM-DD. Leave out for the next good beach day.'),
        }),
    },
    propose_save_favourite_beach: {
        description: 'Show a card offering to save a beach as a favourite. Its location is looked up for you. Saves nothing: the person confirms on the card, where they can change it.',
        args: SaveBeachArgs,
        parameters: OBJ({
            name: STR('The beach as locals call it, for example "Sunnyside North Beach".'),
            region: STR('Suburb or town, when you know it, for example "Mount Eliza". Name the state only when it is not Victoria.'),
            facing_direction: {
                type: 'STRING',
                enum: [...COMPASS_POINTS],
                description: 'Where the sand looks out to the water, from your knowledge of the coast (the east shore of Port Phillip Bay faces W). Leave out only when you do not know.',
            },
            popularity_tier: { type: 'STRING', enum: [...POPULARITY_TIERS], description: 'hidden_gem is rarely busy, local_favourite is busy on warm weekends, popular_hub on most fine days.' },
            vibe_notes: STR('A few words on its character, when you know it or the person said so.'),
            latitude: NUM('Only as suggest_beaches gave it, in decimal degrees.'),
            longitude: NUM('Only as suggest_beaches gave it, in decimal degrees.'),
        }, ['name']),
    },
    propose_remove_favourite_beach: {
        description: 'Show a card offering to remove one of the favourite beaches. Saves nothing and removes nothing: the person confirms on the card.',
        args: RemoveBeachArgs,
        parameters: OBJ({
            beach_id: STR('Its id from get_spells_and_beach_day, when you know it.'),
            name: STR('Its name, when you do not have the id.'),
        }),
    },
    propose_add_shopping_items: {
        description: 'Show a card offering to add items to the shopping list. Saves nothing: the person confirms on the card.',
        args: AddShoppingArgs,
        parameters: OBJ({
            items: {
                type: 'ARRAY',
                items: OBJ({
                    name: STR('The product, short and in the person\'s language, for example "Chicken thighs".'),
                    quantity: NUM('How many or how much, when it matters.'),
                    unit: STR('g, kg, ml, L or a word such as "tin"; leave out for a simple count.'),
                    category: STR('One of the shopping categories listed in your instructions, exactly as written there.'),
                    notes: STR('A short note, for example the recipe it is for.'),
                }, ['name']),
            },
        }, ['items']),
    },
    propose_update_pantry: {
        description: 'Show a card offering to change the pantry: add items, or mark items used, used up or running low. Saves nothing: the person confirms on the card.',
        args: UpdatePantryArgs,
        parameters: OBJ({
            items: {
                type: 'ARRAY',
                items: OBJ({
                    action: {
                        type: 'STRING',
                        enum: ['add', 'use', 'use_up', 'low'],
                        description: 'add: more of it came home. use: "quantity" of it was used. use_up: none left. low: "quantity" is about what is left.',
                    },
                    name: STR('The product. For use, use_up and low, the name it has in the pantry.'),
                    pantry_item_id: STR('Its id from get_pantry_items, when you know it.'),
                    quantity: NUM('See action.'),
                    unit: STR('g, kg, ml, L; leave out for a simple count.'),
                    location: { type: 'STRING', enum: [...PANTRY_LOCATIONS], description: 'Where a new item is kept.' },
                    expires_on: STR('Use-by date of a new item, YYYY-MM-DD, when known.'),
                }, ['action', 'name']),
            },
        }, ['items']),
    },
    propose_create_calendar_event: {
        description: 'Show a card offering to add an event to the family calendar. Saves nothing: the person confirms on the card.',
        args: CreateEventArgs,
        parameters: OBJ({
            title: STR('Short title.'),
            start: STR('Local date and time at home, YYYY-MM-DDTHH:mm, with no offset.'),
            end: STR('Same form. Leave out when unknown: one hour is assumed.'),
            all_day: { type: 'BOOLEAN', description: 'True when no time was given and the event is about a day.' },
            location: STR('Where, when known.'),
            notes: STR('Anything else worth keeping.'),
        }, ['title', 'start']),
    },
    propose_create_task: {
        description: 'Show a card offering to add a to-do. Saves nothing: the person confirms on the card.',
        args: CreateTaskArgs,
        parameters: OBJ({
            title: STR('What to do.'),
            due_date: STR('YYYY-MM-DD, when there is one.'),
            priority: { type: 'STRING', enum: ['high', 'medium', 'low'], description: 'Only when the person said how important it is.' },
            notes: STR('Details, when useful.'),
        }, ['title']),
    },
    propose_complete_task: {
        description: 'Show a card offering to tick off an existing to-do. Saves nothing: the person confirms on the card.',
        args: CompleteTaskArgs,
        parameters: OBJ({
            task_id: STR('Its id from get_tasks, when you know it.'),
            title: STR('Its title, when you do not have the id.'),
        }),
    },
    get_morning_briefing: {
        description: 'Today\'s Morning Briefing, gathered at once: today\'s events (birthdays included), the to-dos due today or overdue, pantry items to use within 48 hours, today\'s weather at home and the next good beach day with the best wind-sheltered favourite beach, plus a short summary. Only the parts the household keeps in its briefing.',
        args: SpellArgs,
        parameters: null,
    },
    get_notes: {
        description: 'The family\'s Shared Notes (the Posts page), newest first, up to 30: who wrote each one (name and D / M initial), how long ago, whether it is pinned to the wall Kiosk, its words, and who has seen it.',
        args: NotesArgs,
        parameters: OBJ({
            query: STR('Only notes whose words contain this, for example "parcel".'),
            pinned_only: { type: 'BOOLEAN', description: 'Only the notes pinned to the Kiosk.' },
        }),
    },
    propose_create_note: {
        description: 'Show a card offering to leave a Shared Note for the family (the Posts page), signed with the person\'s initial, and pinned to the wall Kiosk if they want. Saves nothing: the person confirms on the card, where they can change the words and the Kiosk switch.',
        args: CreateNoteArgs,
        parameters: OBJ({
            content: STR(`The note in the person's voice, addressed to whoever it is for, for example "Sam, the parcel is on the bench." In the person's language, at most ${MAX_NOTE_LENGTH} characters, no greeting or signature.`),
            pin_to_kiosk: { type: 'BOOLEAN', description: 'True when the person asks for it on the Kiosk, the wall display or pinned. Leave out otherwise: the card has a switch for it.' },
        }, ['content']),
    },
    get_smart_home_devices: {
        description: 'The home\'s devices that the parents share with Circe (lights, switches, scenes, scripts, climate, locks, sensors, cameras), by room, with their live state. Also says whether Home Assistant is reachable.',
        args: SmartHomeArgs,
        parameters: OBJ({
            query: STR('Only devices or rooms whose name contains this, for example "lamp".'),
            room: STR('Only this room, for example "Lounge".'),
            kind: { type: 'STRING', enum: [...SMART_HOME_DOMAINS], description: 'Only this kind.' },
        }),
    },
    propose_smart_home_action: {
        description: 'Show a card offering to use devices. Saves nothing and moves nothing: the person confirms on the card. A lock goes alone in its own call.',
        args: SmartHomeActionArgs,
        parameters: OBJ({
            actions: {
                type: 'ARRAY',
                items: OBJ({
                    service: {
                        type: 'STRING',
                        enum: [...SMART_HOME_SERVICES],
                        description: 'switch/toggle flips a switch: look at its state first, and leave it out when it is already as wanted.',
                    },
                    entity_id: STR('Exactly as get_smart_home_devices gives it.'),
                    brightness_pct: { type: 'INTEGER', description: 'light/turn_on only, 1 to 100, for a dimmable light.' },
                    temperature: NUM('climate/set_temperature only, in the unit the device shows.'),
                }, ['service', 'entity_id']),
            },
        }, ['actions']),
    },
};

/** What generateContent receives in tools[].functionDeclarations. */
export const functionDeclarations = ({ smartHome = true } = {}): Array<Record<string, unknown>> =>
    [...READ_TOOLS, ...WRITE_TOOLS].filter((name) => smartHome || !isSmartHomeTool(name)).map((name) => ({
        name,
        description: TOOLS[name].description,
        ...(TOOLS[name].parameters ? { parameters: TOOLS[name].parameters } : {}),
    }));

export interface ValidationIssue {
    path: string;
    message: string;
}

export const issuesOf = (error: z.ZodError): ValidationIssue[] =>
    error.issues.slice(0, 20).map((issue) => ({ path: issue.path.join('.'), message: issue.message }));

// ─── /chat ───────────────────────────────────────────────────────────────────

export const MAX_MESSAGES = 60;
export const MAX_USER_TEXT = 2000;

export const ChatRequestSchema = z.object({
    messages: z.array(z.object({
        role: z.enum(['user', 'circe']),
        text: z.string().max(8000),
    })).min(1).max(MAX_MESSAGES),
    cards: z.array(z.object({
        kind: z.enum(ACTION_KINDS),
        status: z.enum(['waiting', 'cast', 'dismissed']),
        summary: z.string().trim().max(500),
    })).max(30).optional(),
    language: z.string().regex(/^[a-z]{2}$/).optional(),
}).refine((body) => {
    const last = body.messages[body.messages.length - 1];
    return last?.role === 'user' && last.text.trim().length > 0 && last.text.length <= MAX_USER_TEXT;
}, { error: `the last message is the person's, 1 to ${MAX_USER_TEXT} characters`, path: ['messages'] });

// ─── /execute ────────────────────────────────────────────────────────────────

const ref = z.string().trim().min(1).max(40);
const uniqueRefs = (items: ReadonlyArray<{ ref: string }>) => new Set(items.map((item) => item.ref)).size === items.length;

const ShoppingItemSchema = z.object({
    ref,
    name: text(255),
    quantity: amount.nullable(),
    unit: text(50).nullable(),
    category: text(50),
    notes: text(500).nullable(),
});

const PantryItemSchema = z.object({
    ref,
    change: z.enum(['add', 'update']),
    pantryItemId: uuid.nullable(),
    name: text(255),
    quantity: amount.nullable(),
    unit: text(50).nullable(),
    location: z.enum(PANTRY_LOCATIONS),
    expiresOn: day.nullable(),
    previousQuantity: z.number().min(0).max(99_999_999).nullable(),
}).refine((item) => (item.change === 'add') === (item.pantryItemId === null), {
    error: 'an update names its pantry item, an addition does not',
    path: ['pantryItemId'],
}).refine((item) => item.change === 'add' || item.quantity !== null, {
    error: 'an update needs a quantity',
    path: ['quantity'],
});

const strictLocalTime = z.string().refine(isLocalTime, { error: 'YYYY-MM-DDTHH:mm' });

const EventSchema = z.object({
    title: text(255),
    start: strictLocalTime,
    end: strictLocalTime.nullable(),
    allDay: z.boolean(),
    location: text(255).nullable(),
    notes: text(2000).nullable(),
}).refine((event) => event.end === null || event.end > event.start, endsAfterStart);

const SmartHomeItemSchema = z.object({
    ref,
    entityId: EntityIdSchema,
    service: z.enum(SMART_HOME_SERVICES),
    brightnessPct: brightness.nullable(),
    temperature: temperature.nullable(),
    expectedState: z.string().min(1).max(255).nullable(),
    confirmed: z.boolean().optional(),
})
    .refine((item) => fitsDevice(item.service, item.entityId), { error: 'this service is not for this kind of device', path: ['service'] })
    .refine((item) => item.brightnessPct === null || item.service === 'light/turn_on', { error: 'only with light/turn_on', path: ['brightnessPct'] })
    .refine((item) => (item.temperature !== null) === (item.service === 'climate/set_temperature'), {
        error: 'needed with climate/set_temperature, and only there',
        path: ['temperature'],
    })
    .refine((item) => (item.expectedState !== null) === (item.service === 'switch/toggle'), {
        error: 'needed with switch/toggle, and only there',
        path: ['expectedState'],
    });

const ActionSchema = z.discriminatedUnion('kind', [
    z.object({
        kind: z.literal('add_shopping_items'),
        items: z.array(ShoppingItemSchema).min(1).max(MAX_ITEMS_PER_CARD).refine(uniqueRefs, { error: 'each item has its own ref' }),
    }),
    z.object({
        kind: z.literal('update_pantry'),
        items: z.array(PantryItemSchema).min(1).max(MAX_ITEMS_PER_CARD)
            .refine(uniqueRefs, { error: 'each item has its own ref' })
            .refine((items) => {
                const ids = items.map((item) => item.pantryItemId).filter(Boolean);
                return new Set(ids).size === ids.length;
            }, { error: 'a pantry item changes once per card' }),
    }),
    z.object({ kind: z.literal('create_calendar_event'), event: EventSchema }),
    z.object({
        kind: z.literal('create_task'),
        task: z.object({
            title: text(255),
            dueDate: day.nullable(),
            priority: z.enum(TASK_PRIORITIES).nullable(),
            notes: text(2000).nullable(),
        }),
    }),
    z.object({ kind: z.literal('complete_task'), completion: z.object({ taskId: uuid, title: text(255) }) }),
    z.object({
        kind: z.literal('save_favourite_beach'),
        beach: z.object({
            name: text(120),
            region: text(120).nullable(),
            latitude: latitude.nullable(),
            longitude: longitude.nullable(),
            facingDirection: compassPoint,
            popularityTier,
            vibeNotes: text(500).nullable(),
        }).refine((beach) => (beach.latitude === null) === (beach.longitude === null), wholePlace),
    }),
    z.object({ kind: z.literal('remove_favourite_beach'), removal: z.object({ beachId: uuid, name: text(120) }) }),
    z.object({
        kind: z.literal('smart_home_action'),
        items: z.array(SmartHomeItemSchema).min(1).max(MAX_DEVICES_PER_CARD)
            .refine(uniqueRefs, { error: 'each item has its own ref' })
            .refine((items) => eachOnce(items.map((item) => item.entityId)), { error: 'each device once' })
            .refine((items) => locksStandAlone(items.map((item) => item.service)), { error: 'a lock has a card of its own' }),
    }),
    z.object({
        kind: z.literal('create_note'),
        note: z.object({ content: text(MAX_NOTE_LENGTH), pinToKiosk: z.boolean() }).strict(),
    }),
]);

export const ExecuteRequestSchema = z.object({
    proposalId: uuid,
    action: ActionSchema,
});

// The Zod types and the shared wire types must stay the same contract.
type Assert<T extends true> = T;
export type ChatContractHolds = Assert<z.infer<typeof ChatRequestSchema> extends CastChatRequest ? true : false>;
export type ExecuteContractHolds = Assert<z.infer<typeof ExecuteRequestSchema> extends CastExecuteRequest ? true : false>;
export type ActionContractHolds = Assert<CastAction extends z.infer<typeof ActionSchema> ? true : false>;
