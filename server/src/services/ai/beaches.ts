// Circe: "Beaches You Might Like". Gemini (structured output, free tier) reads
// the family's Favourite Beaches, their vibe notes and the next good beach
// day's weather, and suggests two or three Victorian beaches they have not
// saved yet. Without a key, or when Gemini fails, Circe answers from its own
// short list of well-known Victorian beaches instead, ranked the same way
// (sheltered from the day's wind, closest in vibe), so the button always helps.

import type {
    BeachPopularityTier,
    BeachSuggestion,
    BeachSuggestionsResult,
    CompassPoint,
    FavouriteBeach,
    ForecastDay,
} from '@openfamily/shared';
import { COMPASS_POINTS, POPULARITY_TIERS, compassPointOf, windShelter } from '../../lib/beachDay';
import { normaliseItemName } from '../../lib/itemNames';
import logger from '../../lib/logger';
import { AiError, type AiSettings } from './index';
import { geminiComplete } from './gemini';
import { DEFAULT_RECEIPT_MODEL, resolveGeminiAi } from './receipt';

const MAX_SUGGESTIONS = 3;
const BEACH_TIMEOUT_MS = 45_000;

/** Circe's fallback list: well-known Victorian beaches, the way they face, how busy they usually are. */
export const BUILT_IN_BEACHES: ReadonlyArray<Omit<BeachSuggestion, 'reason' | 'reasonKey' | 'shelter'>> = [
    { name: 'Half Moon Bay', region: 'Black Rock', facingDirection: 'W', popularityTier: 'local_favourite', vibeNotes: 'sheltered cove, calm bay water, sandstone cliffs, snorkelling' },
    { name: 'Brighton Beach', region: 'Brighton', facingDirection: 'W', popularityTier: 'popular_hub', vibeNotes: 'bathing boxes, long sandy stretch, city skyline views' },
    { name: 'St Kilda Beach', region: 'St Kilda', facingDirection: 'W', popularityTier: 'popular_hub', vibeNotes: 'pier, cafes, lively, long sandy beach' },
    { name: 'Mordialloc Beach', region: 'Mordialloc', facingDirection: 'SW', popularityTier: 'local_favourite', vibeNotes: 'creek mouth, pier, family friendly, calm bay water' },
    { name: 'Frankston Beach', region: 'Frankston', facingDirection: 'W', popularityTier: 'popular_hub', vibeNotes: 'long sandy beach, pier, waterfront cafes, calm water' },
    { name: 'Mills Beach', region: 'Mornington', facingDirection: 'NW', popularityTier: 'local_favourite', vibeNotes: 'bathing boxes, shallow calm water, rock pools' },
    { name: 'Rosebud Beach', region: 'Rosebud', facingDirection: 'N', popularityTier: 'popular_hub', vibeNotes: 'shallow calm water, foreshore, family friendly' },
    { name: 'Sorrento Front Beach', region: 'Sorrento', facingDirection: 'N', popularityTier: 'popular_hub', vibeNotes: 'pier, shallow calm bay, village cafes' },
    { name: 'Portarlington Beach', region: 'Bellarine Peninsula', facingDirection: 'N', popularityTier: 'local_favourite', vibeNotes: 'pier, calm shallow water, quiet town feel' },
    { name: 'Williamstown Beach', region: 'Williamstown', facingDirection: 'SW', popularityTier: 'local_favourite', vibeNotes: 'grassy foreshore, calm bay water, historic seaside' },
    { name: 'Altona Beach', region: 'Altona', facingDirection: 'SE', popularityTier: 'local_favourite', vibeNotes: 'long pier, shallow calm water, foreshore path' },
    { name: 'Point Leo Beach', region: 'Mornington Peninsula', facingDirection: 'S', popularityTier: 'local_favourite', vibeNotes: 'surf beach, wide sand, rock platforms' },
    { name: 'Shoreham Beach', region: 'Mornington Peninsula', facingDirection: 'S', popularityTier: 'hidden_gem', vibeNotes: 'quiet, rock pools, bush backdrop' },
    { name: 'Torquay Front Beach', region: 'Surf Coast', facingDirection: 'SE', popularityTier: 'popular_hub', vibeNotes: 'patrolled, gentle waves, family crowd' },
    { name: 'Lorne Beach', region: 'Great Ocean Road', facingDirection: 'E', popularityTier: 'popular_hub', vibeNotes: 'patrolled, pier, cafes, forest backdrop' },
];

const BEACH_SCHEMA: Record<string, unknown> = {
    type: 'object',
    additionalProperties: false,
    required: ['suggestions'],
    properties: {
        suggestions: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['name', 'region', 'facingDirection', 'popularityTier', 'vibeNotes', 'reason'],
                properties: {
                    name: { type: 'string', description: 'The beach as locals call it, e.g. "Half Moon Bay".' },
                    region: { type: 'string', description: 'Suburb or area in Victoria, e.g. "Black Rock".' },
                    facingDirection: { type: 'string', enum: [...COMPASS_POINTS], description: 'The compass point the beach looks out to sea towards.' },
                    popularityTier: { type: 'string', enum: [...POPULARITY_TIERS] },
                    vibeNotes: { type: 'string', description: 'A few words on its character, e.g. "quiet, rocky shoreline, calm bay water".' },
                    reason: { type: 'string', description: 'One short sentence on why this family would like it on that day.' },
                },
            },
        },
    },
};

const LANGUAGE_NAMES: Record<string, string> = {
    en: 'Australian English', fr: 'French', de: 'German', es: 'Spanish', ca: 'Catalan', pt: 'Portuguese', ru: 'Russian', zh: 'Simplified Chinese', ja: 'Japanese',
};

export interface BeachSuggestionInput {
    favourites: readonly FavouriteBeach[];
    day: ForecastDay | null;
    language: string;
}

const describeDay = (day: ForecastDay | null): string => {
    if (!day) return 'No forecast is available; suggest beaches that suit a typical warm summer day.';
    const wind = day.windDirectionDeg === null ? `${day.windMaxKmh} km/h` : `${day.windMaxKmh} km/h from the ${compassPointOf(day.windDirectionDeg)}`;
    return `The next good beach day is ${day.date}: top ${day.tempMaxC} °C, ${day.rainChancePct} % chance of rain, wind up to ${wind}.`;
};

export function buildBeachPrompt(input: BeachSuggestionInput): { system: string; user: string } {
    const language = LANGUAGE_NAMES[input.language.slice(0, 2)] ?? LANGUAGE_NAMES.en;
    const favourites = input.favourites.length > 0
        ? input.favourites.map((beach) => `- ${beach.name}${beach.region ? ` (${beach.region})` : ''}, faces ${beach.facingDirection}, ${beach.popularityTier.replace('_', ' ')}${beach.vibeNotes ? `: ${beach.vibeNotes}` : ''}`).join('\n')
        : '- (none saved yet: suggest varied, well-loved beaches near Melbourne)';
    return {
        system: [
            'You suggest real, public swimming beaches in Victoria, Australia, for a family app.',
            'Only name beaches that exist and are publicly accessible. Never repeat a beach the family already saved.',
            'facingDirection is where the beach looks out to the water (a beach on the east shore of Port Phillip Bay faces W).',
            'Prefer beaches sheltered from the forecast wind: wind blowing from the land (offshore) leaves the water calm near the shore.',
            'popularityTier: hidden_gem (rarely busy), local_favourite (busy on warm weekends), popular_hub (busy most fine days).',
            `Write vibeNotes and reason in ${language}, plainly and briefly. Keep beach names as locals write them.`,
        ].join('\n'),
        user: [
            'The family\'s favourite beaches:',
            favourites,
            '',
            describeDay(input.day),
            '',
            `Suggest ${MAX_SUGGESTIONS} beaches they might like, matching the vibe of their favourites.`,
        ].join('\n'),
    };
}

const text = (value: unknown, max: number): string =>
    (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');

const sameBeach = (a: string, b: string): boolean => {
    const left = normaliseItemName(a.replace(/\bbeach\b/gi, ''));
    const right = normaliseItemName(b.replace(/\bbeach\b/gi, ''));
    return Boolean(left) && left === right;
};

const shelterFor = (facing: CompassPoint, day: ForecastDay | null) =>
    windShelter(facing, day?.windDirectionDeg ?? null, day?.windMaxKmh ?? null);

/** Gemini's answer, checked: real fields only, no beach the family has, at most three. */
export function validateBeachSuggestions(raw: unknown, input: BeachSuggestionInput): BeachSuggestion[] {
    const list = raw && typeof raw === 'object' && Array.isArray((raw as { suggestions?: unknown }).suggestions)
        ? (raw as { suggestions: unknown[] }).suggestions
        : [];
    const out: BeachSuggestion[] = [];
    for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const item = entry as Record<string, unknown>;
        const name = text(item.name, 120);
        if (!name) continue;
        if (input.favourites.some((beach) => sameBeach(beach.name, name)) || out.some((beach) => sameBeach(beach.name, name))) continue;
        const facingDirection = COMPASS_POINTS.includes(item.facingDirection as CompassPoint) ? item.facingDirection as CompassPoint : null;
        if (!facingDirection) continue;
        out.push({
            name,
            region: text(item.region, 120),
            facingDirection,
            popularityTier: POPULARITY_TIERS.includes(item.popularityTier as BeachPopularityTier) ? item.popularityTier as BeachPopularityTier : 'local_favourite',
            vibeNotes: text(item.vibeNotes, 300),
            reason: text(item.reason, 300),
            shelter: shelterFor(facingDirection, input.day).shelter,
        });
        if (out.length === MAX_SUGGESTIONS) break;
    }
    return out;
}

const words = (value: string | null | undefined): Set<string> =>
    new Set((value ?? '').toLowerCase().split(/[^\p{L}]+/u).filter((word) => word.length > 3));

/**
 * The fallback: Circe's own list, without the family's beaches, best first by
 * shelter from the day's wind and by how many vibe words they share.
 */
export function builtInSuggestions(input: BeachSuggestionInput): BeachSuggestion[] {
    const liked = new Set(input.favourites.flatMap((beach) => [...words(beach.vibeNotes)]));
    const tiers = new Set(input.favourites.map((beach) => beach.popularityTier));
    return BUILT_IN_BEACHES
        .filter((beach) => !input.favourites.some((saved) => sameBeach(saved.name, beach.name)))
        .map((beach) => {
            const shared = [...words(beach.vibeNotes)].filter((word) => liked.has(word)).length;
            const { shelter, score } = shelterFor(beach.facingDirection, input.day);
            const rank = score * 2 + shared + (tiers.has(beach.popularityTier) ? 0.5 : 0);
            return { beach, shelter, shared, rank };
        })
        .sort((a, b) => b.rank - a.rank || a.beach.name.localeCompare(b.beach.name))
        .slice(0, MAX_SUGGESTIONS)
        .map(({ beach, shelter, shared }) => ({
            ...beach,
            shelter,
            // Worded by the app, so it reads in every language.
            reason: '',
            reasonKey: shelter === 'sheltered' ? 'sheltered' as const : shared > 0 ? 'similar_vibe' as const : 'local_classic' as const,
        }));
}

type BeachAsker = (settings: AiSettings, prompt: { system: string; user: string; jsonSchema: Record<string, unknown>; timeoutMs: number }) => Promise<Record<string, unknown>>;
let askerForTests: BeachAsker | null = null;

/** Tests answer in Gemini's place; null restores the real call. */
export const setBeachAskerForTests = (asker: BeachAsker | null): void => {
    askerForTests = asker;
};

/** Two or three beaches the family might like: from Gemini when it can, else from Circe's list. */
export async function suggestBeaches(familyId: string, input: BeachSuggestionInput): Promise<BeachSuggestionsResult> {
    const model = process.env.GEMINI_BEACH_MODEL?.trim() || process.env.GEMINI_RECEIPT_MODEL?.trim() || DEFAULT_RECEIPT_MODEL;
    const ai = await resolveGeminiAi(familyId, model);
    if (!ai) {
        return { suggestions: builtInSuggestions(input), source: 'built_in', aiStatus: 'not_configured', model: null };
    }
    try {
        const prompt = { ...buildBeachPrompt(input), jsonSchema: BEACH_SCHEMA, timeoutMs: BEACH_TIMEOUT_MS };
        const raw = askerForTests
            ? await askerForTests(ai.settings, prompt)
            : (await geminiComplete(ai.settings, prompt)).data;
        const suggestions = validateBeachSuggestions(raw, input);
        if (suggestions.length === 0) throw new AiError('AI_INVALID_RESPONSE', 'No usable beach suggestion');
        return { suggestions, source: 'ai', aiStatus: 'ok', model };
    } catch (error) {
        logger.warn('spells.beach_suggestions_failed', {
            code: error instanceof AiError ? error.code : 'unknown',
            error: error instanceof Error ? error.message : String(error),
        });
        return { suggestions: builtInSuggestions(input), source: 'built_in', aiStatus: 'failed', model };
    }
}
