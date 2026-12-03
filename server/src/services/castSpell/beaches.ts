// Cast a Spell and the beach: how each favourite is now and on the next good
// beach day, beaches the family might like, and cards to save or remove one.
// The weather and the sea are read for each beach (lib/beachConditions); nothing
// here writes. Saving is execute.ts, once the person taps Cast.

import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { BeachOutlook, BeachRanking, CastBeachProposal, FavouriteBeach, RankedBeach } from '@openfamily/shared';
import { compassPointOf } from '../../lib/beachDay';
import { BeachLookupError, lookupBeach } from '../../lib/beachLookup';
import { alreadySaved, kilometresBetween, knownBeach, sameBeach } from '../../lib/knownBeaches';
import { loadBeaches, MAX_BEACHES, type beachDayOverview } from '../../lib/spells';
import { suggestForFamily } from '../beachSuggestions';
import { compact } from './compact';
import type { ProposalOutcome } from './proposals';
import type { CastContext } from './readTools';
import type { RemoveBeachArgs, SaveBeachArgs, SuggestBeachesArgs } from './schemas';

/** A place this far from where Gemini put the beach is another beach. */
const SAME_PLACE_KM = 15;

// ─── What Gemini is told ─────────────────────────────────────────────────────

const from = (degrees: number | null | undefined): string | null => (degrees === null || degrees === undefined ? null : compassPointOf(degrees));

const WATER = {
    post_rain_caution: 'caution: rain in the 48 hours before, check the EPA Beach Report before swimming',
    dry_check_epa: 'dry lately, still check the EPA Beach Report before swimming',
} as const;

const outlookOf = (outlook: BeachOutlook): Record<string, unknown> => {
    const { conditions, quietWindow, verdict } = outlook;
    const { now, day, marine } = conditions;
    return {
        wind_shelter: outlook.shelter,
        verdict: verdict?.level,
        against_it: verdict?.reasons,
        expected_crowd: outlook.crowd,
        quietest: quietWindow.anyTime || quietWindow.beforeHour === null ? null : `before ${quietWindow.beforeHour}:00 or after ${quietWindow.afterHour}:00`,
        conditions: conditions.status === 'ok' ? null
            : conditions.status === 'no_coordinates'
                ? 'no location saved for this beach, so these come from the forecast at home'
                : 'the conditions at this beach cannot be read right now',
        now: now ? compact({ temp_c: now.tempC, wind_kmh: now.windKmh, gusts_kmh: now.windGustKmh, wind_from: from(now.windDirectionDeg) }) : null,
        max_temp_c: day?.tempMaxC,
        rain_chance_pct: day?.rainChancePct,
        max_wind_kmh: day?.windMaxKmh,
        main_wind_from: from(day?.windDirectionDeg),
        max_uv: day?.uvIndexMax,
        rain_48h_mm: conditions.rainBeforeMm,
        water_quality: outlook.waterQuality ? WATER[outlook.waterQuality] : null,
        wave_height_m: marine?.waveHeightM,
        swell_height_m: marine?.swellHeightM,
        swell_from: from(marine?.swellDirectionDeg),
        wave_period_s: marine?.wavePeriodS,
        water_temp_c: marine?.seaTempC,
        sea: conditions.marineStatus === 'no_data' ? 'the wave model does not reach this sheltered spot' : null,
    };
};

const rankedOf = ({ beach, ...outlook }: RankedBeach): Record<string, unknown> => compact({
    id: beach.id,
    name: beach.name,
    region: beach.region,
    faces: beach.facingDirection,
    vibe: beach.vibeNotes,
    ...outlookOf(outlook),
});

const rankingOf = (ranking: BeachRanking): Array<Record<string, unknown>> => ranking.beaches.map(rankedOf);

/** The beach half of get_spells_and_beach_day. */
export const beachDayOf = (beach: Awaited<ReturnType<typeof beachDayOverview>>): Record<string, unknown> => {
    const next = beach.nextDay;
    return {
        forecast: beach.forecastStatus,
        ...(beach.forecastStatus === 'ok'
            ? next ? {} : { beach_note: 'No day in the forecast meets the household\'s beach criteria.' }
            : { beach_note: 'The weather forecast is unavailable right now, so the next good beach day is not known.' }),
        ...(beach.todayIsOver ? { today_is_over: 'It is past 5 pm, so today no longer counts as the next good beach day.' } : {}),
        ...(beach.today.beaches.length === 0 ? { beaches_note: 'No favourite beaches are saved yet.' } : {}),
        next_good_beach_day: next
            ? compact({
                date: next.day.date,
                max_temp_c: next.day.tempMaxC,
                rain_chance_pct: next.day.rainChancePct,
                wind_kmh: next.day.windMaxKmh,
                uv_index_max: next.day.uvIndexMax,
                water: WATER[next.waterQuality],
            })
            : null,
        favourite_beaches_now: rankingOf(beach.today),
        // The same day twice would only be read twice.
        ...(beach.next && beach.next !== beach.today ? { favourite_beaches_on_next_good_day: rankingOf(beach.next) } : {}),
    };
};

const AI_NOTES = {
    ok: null,
    not_configured: 'These come from Circe\'s own short list.',
    rate_limited: 'Gemini is at its limit for now, so these come from Circe\'s own short list.',
    unauthorized: 'Gemini refused the key, so these come from Circe\'s own short list. A parent should check GEMINI_API_KEY.',
    failed: 'Gemini could not be asked, so these come from Circe\'s own short list.',
} as const;

/** suggest_beaches */
export const suggestBeaches = async (context: CastContext, args: z.infer<typeof SuggestBeachesArgs>): Promise<Record<string, unknown>> => {
    const { result, favourites, dateOutOfReach } = await suggestForFamily(context.familyId, { vibe: args.vibe, date: args.date }, context.now);
    return compact({
        units: 'Temperatures in °C, wind in km/h, rain in mm, waves in m.',
        for_date: result.date,
        date_note: dateOutOfReach
            ? 'The day asked for is past or further than the 7-day forecast: these conditions are for for_date. Say so.'
            : result.date ? null : 'The weather forecast is unavailable right now, so the weather on the day is not known.',
        source_note: AI_NOTES[result.aiStatus],
        suggestions: result.suggestions.map((beach) => compact({
            name: beach.name,
            region: beach.region,
            latitude: beach.latitude,
            longitude: beach.longitude,
            facing_direction: beach.facingDirection,
            popularity_tier: beach.popularityTier,
            vibe: beach.vibeNotes,
            why_it_fits: beach.whyItFits || beach.reasonKey,
            ...outlookOf(beach.outlook),
        })),
        saved_favourites_that_day: rankingOf(favourites).slice(0, 5),
    });
};

// ─── Cards ───────────────────────────────────────────────────────────────────

/** propose_save_favourite_beach: looks the beach up, then offers to save it. */
export const proposeSaveBeach = async (args: z.infer<typeof SaveBeachArgs>, context: CastContext): Promise<ProposalOutcome> => {
    const saved = await loadBeaches(context.familyId, undefined, context.read);
    const given = args.latitude !== undefined && args.longitude !== undefined ? { latitude: args.latitude, longitude: args.longitude } : null;
    const double = alreadySaved(saved, { name: args.name, ...(given ?? { latitude: null, longitude: null }) });
    if (double) return { ok: false, error: 'already_a_favourite', details: { beach: { id: double.id, name: double.name, region: double.region } } };
    if (saved.length >= MAX_BEACHES) return { ok: false, error: 'too_many_beaches', details: { max: MAX_BEACHES } };

    const notes: string[] = [];
    let matches: Awaited<ReturnType<typeof lookupBeach>>['matches'] = [];
    try {
        matches = (await lookupBeach(args.name, args.region)).matches;
    } catch (error) {
        if (!(error instanceof BeachLookupError)) throw error;
        notes.push('The map could not be asked where it is right now.');
    }
    // A place Gemini named is only a hint: the map's own pin is used when it agrees.
    const nearby = given ? matches.filter((match) => kilometresBetween(match, given) < SAME_PLACE_KM) : matches;
    const match = nearby.find((candidate) => candidate.exact) ?? (given ? null : nearby[0] ?? null);
    const place = match ?? given;
    const known = knownBeach(args.name, place);

    const beach: CastBeachProposal = {
        name: match?.exact && sameBeach(match.name, args.name) ? match.name : args.name,
        region: args.region ?? match?.region ?? known?.region ?? null,
        latitude: place?.latitude ?? null,
        longitude: place?.longitude ?? null,
        facingDirection: known?.facingDirection ?? args.facing_direction ?? null,
        popularityTier: args.popularity_tier ?? known?.popularityTier ?? 'local_favourite',
        vibeNotes: args.vibe_notes ?? known?.vibeNotes ?? null,
        location: match?.exact ? 'exact' : place ? 'approximate' : 'missing',
    };
    if (alreadySaved(saved, beach)) return { ok: false, error: 'already_a_favourite', details: { beach: { name: beach.name, region: beach.region } } };

    if (beach.location === 'approximate') notes.push('Only the area was found, so the location on the card is approximate.');
    if (beach.location === 'missing') notes.push('Its location was not found: the person can type it on the card, or save it without live conditions.');
    if (beach.facingDirection === null) notes.push('The way it faces is not known: the person picks it on the card before casting.');
    const others = matches.filter((candidate) => candidate.exact && candidate !== match && sameBeach(candidate.name, args.name));
    if (!args.region && !given && others.length > 0) {
        notes.push(`Other beaches of this name: ${others.map((candidate) => candidate.label).join(' | ')}. Say which one the card is for.`);
    }
    return { ok: true, proposal: { id: randomUUID(), kind: 'save_favourite_beach', beach }, ...(notes.length > 0 ? { note: notes.join(' ') } : {}) };
};

/** propose_remove_favourite_beach */
export const proposeRemoveBeach = async (args: z.infer<typeof RemoveBeachArgs>, context: CastContext): Promise<ProposalOutcome> => {
    const saved = await loadBeaches(context.familyId, undefined, context.read);
    const card = (beach: FavouriteBeach): ProposalOutcome => ({
        ok: true,
        proposal: { id: randomUUID(), kind: 'remove_favourite_beach', removal: { beachId: beach.id, name: beach.name, region: beach.region } },
    });
    const choices = (beaches: readonly FavouriteBeach[]) => beaches.slice(0, 10).map(({ id, name, region }) => ({ id, name, region }));

    if (args.beach_id) {
        const beach = saved.find((candidate) => candidate.id === args.beach_id);
        return beach ? card(beach) : { ok: false, error: 'no_favourite_beach_with_this_id', details: { favourites: choices(saved) } };
    }
    const exact = saved.filter((beach) => sameBeach(beach.name, args.name!));
    const similar = exact.length > 0 ? exact : saved.filter((beach) => beach.name.toLowerCase().includes(args.name!.toLowerCase()));
    if (similar.length === 1) return card(similar[0]);
    return {
        ok: false,
        error: similar.length > 0 ? 'several_beaches_match' : 'not_a_favourite',
        details: { favourites: choices(similar.length > 0 ? similar : saved) },
    };
};
