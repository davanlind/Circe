// Cast a Spell, the read tools: what Circe looks up by itself while it answers.
// They only ever SELECT. Completed recurring chores are not reopened here (the
// Tasks page and the scheduler do that): a chat turn changes nothing.

import type { z } from 'zod';
import type { CastReadTool } from '@openfamily/shared';
import type { QueryFn } from '../../db';
import { itemSimilarity, normaliseItemName } from '../../lib/itemNames';
import logger from '../../lib/logger';
import { withTextLines } from '../../lib/recipeLines';
import { beachDayOverview, listRules } from '../../lib/spells';
import { addDays } from '../../lib/timeZone';
import { listAppointments } from '../../routes/appointments';
import { compact } from './compact';
import { MAX_CALENDAR_DAYS, TOOLS } from './schemas';
import type { CalendarArgs, PantryArgs, RecipeArgs, ShoppingArgs, SmartHomeArgs, TaskArgs } from './schemas';
import { readSmartHome } from './smartHome';

export interface CastContext {
    familyId: string;
    /** SELECT statements only: see readOnly(). */
    read: QueryFn;
    now: Date;
    /** The family's day, YYYY-MM-DD. */
    today: string;
}

/** The chat's database handle: anything but a plain SELECT is refused before it reaches PostgreSQL. */
export const readOnly = (run: QueryFn): QueryFn => async (sql, params) => {
    if (!/^\s*SELECT\b/i.test(sql) || /\bFOR\s+(?:NO\s+KEY\s+)?(?:UPDATE|SHARE|KEY)\b|;\s*\S/i.test(sql)) {
        throw new Error('cast_spell: a chat turn may only read');
    }
    return run(sql, params);
};

export const numberOrNull = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
};

const looksLike = (name: string, query: string): boolean => {
    const plain = normaliseItemName(name);
    const wanted = normaliseItemName(query);
    return name.toLowerCase().includes(query.toLowerCase())
        || (wanted !== '' && plain.includes(wanted))
        || itemSimilarity(name, query) >= 0.6;
};

export interface PantryRow {
    id: string;
    name: string;
    quantity: string | number | null;
    unit: string | null;
    location: string;
    expires_on: string | null;
}

export const loadPantry = async (context: CastContext): Promise<PantryRow[]> =>
    (await context.read(
        `SELECT id, name, quantity, unit, location, expires_on::text AS expires_on FROM pantry_items
         WHERE user_id = $1 ORDER BY expires_on ASC NULLS LAST, LOWER(name) LIMIT 500`,
        [context.familyId],
    )).rows as PantryRow[];

const pantryItems = async (context: CastContext, args: z.infer<typeof PantryArgs>) => {
    const limit = args.expiring_within_days === undefined ? null : addDays(context.today, args.expiring_within_days);
    const items = (await loadPantry(context))
        .filter((row) => !args.location || row.location === args.location)
        .filter((row) => !args.query || looksLike(row.name, args.query))
        .filter((row) => !limit || (row.expires_on !== null && row.expires_on <= limit));
    return {
        count: items.length,
        items: items.slice(0, 300).map((row) => compact({
            id: row.id,
            name: row.name,
            quantity: numberOrNull(row.quantity),
            unit: row.unit,
            location: row.location,
            expires_on: row.expires_on,
            expired: row.expires_on !== null && row.expires_on < context.today ? true : null,
            out_of_stock: numberOrNull(row.quantity) === 0 ? true : null,
        })),
    };
};

const shoppingList = async (context: CastContext, args: z.infer<typeof ShoppingArgs>) => {
    const result = await context.read(
        `SELECT id, name, quantity, unit, category, notes, is_checked FROM shopping_items
         WHERE user_id = $1 ${args.include_checked ? '' : 'AND is_checked = false'}
         ORDER BY is_checked, created_at DESC LIMIT 300`,
        [context.familyId],
    );
    return {
        items: result.rows.map((row) => compact({
            name: row.name,
            quantity: numberOrNull(row.quantity),
            unit: row.unit,
            category: row.category,
            notes: row.notes,
            ticked: row.is_checked ? true : null,
        })),
    };
};

const RECIPES_WITH_STEPS = 4;
const RECIPES_LISTED = 80;

const recipes = async (context: CastContext, args: z.infer<typeof RecipeArgs>) => {
    const result = await context.read(
        `SELECT id, name, category, ingredients, instructions, prep_time, cook_time, servings FROM recipes
         WHERE user_id = $1 ORDER BY name LIMIT 500`,
        [context.familyId],
    );
    const all = result.rows.map(withTextLines) as Array<Record<string, unknown> & { name: string; ingredients: string[]; instructions: string[] }>;
    const query = args.query;
    // Recipes named like it first, then those that use it.
    const matching = query
        ? [
            ...all.filter((row) => looksLike(row.name, query)),
            ...all.filter((row) => !looksLike(row.name, query) && row.ingredients.some((line) => line.toLowerCase().includes(query.toLowerCase()))),
        ]
        : all;
    return {
        saved_recipes: all.length,
        ...(query ? { matching: matching.length } : {}),
        recipes: matching.slice(0, query ? 12 : RECIPES_LISTED).map((row, index) => compact({
            name: row.name,
            category: row.category,
            servings: row.servings,
            prep_minutes: row.prep_time,
            cook_minutes: row.cook_time,
            ingredients: row.ingredients,
            steps: query && index < RECIPES_WITH_STEPS ? row.instructions : null,
        })),
    };
};

const calendarEvents = async (context: CastContext, args: z.infer<typeof CalendarArgs>) => {
    const lastDay = addDays(args.start_date, MAX_CALENDAR_DAYS - 1);
    const end = args.end_date < lastDay ? args.end_date : lastDay;
    const events = await listAppointments(context.familyId, `${args.start_date}T00:00:00`, `${end}T23:59:59`);
    return {
        from: args.start_date,
        to: end,
        events: events.slice(0, 200).map((event) => compact({
            title: event.title,
            start: event.is_all_day ? String(event.start_time).slice(0, 10) : String(event.start_time).slice(0, 16),
            end: event.end_time ? (event.is_all_day ? String(event.end_time).slice(0, 10) : String(event.end_time).slice(0, 16)) : null,
            all_day: event.is_all_day ? true : null,
            location: event.location,
            notes: typeof event.notes === 'string' ? event.notes.slice(0, 300) : null,
            people: Array.isArray(event.family_members_data) ? event.family_members_data.map((member: { name: string }) => member.name) : [],
        })),
    };
};

export interface TaskRow {
    id: string;
    title: string;
    due_day: string | null;
    is_completed: boolean;
}

const tasks = async (context: CastContext, args: z.infer<typeof TaskArgs>) => {
    const status = args.status ?? 'pending';
    const result = await context.read(
        `SELECT id, title, description, is_completed, to_char(due_date, 'YYYY-MM-DD') AS due_day, priority, frequency, category, assigned_to
         FROM tasks
         WHERE user_id = $1 ${status === 'all' ? '' : `AND is_completed = ${status === 'completed'}`}
         ORDER BY is_completed, due_date ASC NULLS LAST, created_at DESC LIMIT 200`,
        [context.familyId],
    );
    const members = await context.read('SELECT id, name FROM family_members WHERE user_id = $1', [context.familyId]);
    const names = new Map(members.rows.map((row: { id: string; name: string }) => [row.id, row.name]));
    return {
        tasks: result.rows.map((row) => compact({
            id: row.id,
            title: row.title,
            notes: typeof row.description === 'string' ? row.description.slice(0, 300) : null,
            due: row.due_day,
            overdue: !row.is_completed && row.due_day && row.due_day < context.today ? true : null,
            priority: row.priority === 'Haute' ? 'high' : row.priority === 'Moyenne' ? 'medium' : row.priority === 'Basse' ? 'low' : null,
            repeats: row.frequency && row.frequency !== 'Une fois' ? row.frequency : null,
            category: row.category,
            people: (Array.isArray(row.assigned_to) ? row.assigned_to : []).map((id: string) => names.get(id)).filter(Boolean),
            done: row.is_completed ? true : null,
        })),
    };
};

const CANNOT_READ = 'cannot be read right now';

/** The spells and the beach day are told apart: one that cannot be read must not take the other with it. */
const spellsAndBeachDay = async (context: CastContext) => {
    const [rules, beach] = await Promise.allSettled([
        listRules(context.familyId, context.now),
        beachDayOverview(context.familyId, context.now),
    ]);
    for (const [part, outcome] of [['spells', rules], ['beach_day', beach]] as const) {
        if (outcome.status === 'rejected') {
            logger.warn('cast_spell.tool_failed', { tool: 'get_spells_and_beach_day', part, error: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason) });
        }
    }
    return {
        units: 'Temperatures in °C, wind in km/h, rain in mm.',
        ...(rules.status === 'fulfilled' ? spellsOf(rules.value) : { spells: CANNOT_READ }),
        ...(beach.status === 'fulfilled' ? beachDayOf(beach.value) : { next_good_beach_day: CANNOT_READ }),
    };
};

const spellsOf = (rules: Awaited<ReturnType<typeof listRules>>): Record<string, unknown> => (rules.length === 0
    ? { spells: [], spells_note: 'The household has no spells yet. A parent can add them on the Spells page.' }
    : {
        spells: rules.map((rule) => compact({
            name: rule.name,
            watches: rule.triggerType,
            enabled: rule.enabled,
            does: rule.actionType,
            would_cast_now: rule.status?.matched ?? null,
            day: rule.status?.day,
            sees: rule.status?.details ? compact(rule.status.details as unknown as Record<string, unknown>) : null,
        })),
    });

const beachDayOf = (beach: Awaited<ReturnType<typeof beachDayOverview>>): Record<string, unknown> => {
    const next = beach.nextDay;
    return {
        forecast: beach.forecastStatus,
        ...(beach.forecastStatus === 'ok'
            ? next ? {} : { beach_note: 'No day in the forecast meets the household\'s beach criteria.' }
            : { beach_note: 'The weather forecast is unavailable right now, so the next good beach day is not known.' }),
        ...(beach.beaches.length === 0 ? { beaches_note: 'No favourite beaches are saved yet.' } : {}),
        next_good_beach_day: next
            ? compact({
                date: next.day.date,
                max_temp_c: next.day.tempMaxC,
                rain_chance_pct: next.day.rainChancePct,
                wind_kmh: next.day.windMaxKmh,
                uv_index_max: next.day.uvIndexMax,
                water: next.waterQuality === 'post_rain_caution'
                    ? 'caution: rain in the 48 hours before, check the EPA Beach Report before swimming'
                    : 'dry lately, still check the EPA Beach Report before swimming',
            })
            : null,
        best_beaches: beach.beaches.slice(0, 4).map((entry) => compact({
            name: entry.beach.name,
            region: entry.beach.region,
            wind: entry.shelter,
            crowd: entry.crowd,
        })),
    };
};

/** Runs a read tool with arguments its schema already accepted. */
export const runReadTool = async (name: CastReadTool, args: unknown, context: CastContext): Promise<Record<string, unknown>> => {
    const checked = TOOLS[name].args.parse(args);
    switch (name) {
        case 'get_pantry_items': return pantryItems(context, checked as z.infer<typeof PantryArgs>);
        case 'get_shopping_list': return shoppingList(context, checked as z.infer<typeof ShoppingArgs>);
        case 'get_recipes': return recipes(context, checked as z.infer<typeof RecipeArgs>);
        case 'get_calendar_events': return calendarEvents(context, checked as z.infer<typeof CalendarArgs>);
        case 'get_tasks': return tasks(context, checked as z.infer<typeof TaskArgs>);
        case 'get_spells_and_beach_day': return spellsAndBeachDay(context);
        case 'get_smart_home_devices': return readSmartHome(context, checked as z.infer<typeof SmartHomeArgs>);
    }
};
