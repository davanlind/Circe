import type { BeachRanking, BeachSuggestionsRequest, BeachSuggestionsResult } from '@openfamily/shared';
import { fetchBeachConditions, pointsOf } from '../lib/beachConditions';
import { compareOutlooks, daysStillToCome, outlookFor } from '../lib/beachDay';
import { loadBeachPlan, outlookDayOf, rankingFor } from '../lib/spells';
import { ideasFor } from './ai/beaches';

// Circe: beaches the family might like, with what it is really like there. The
// ideas come from Gemini (or Circe's own list); the wind, weather and sea come
// from the same batched Open-Meteo reading as the favourites', never from a
// model. Used by the Beaches page and by Cast a Spell's suggest_beaches.

export interface FamilySuggestions {
    result: BeachSuggestionsResult;
    /** The family's own beaches on that day, best first. */
    favourites: BeachRanking;
    /** A day was asked for that the forecast does not reach. */
    dateOutOfReach: boolean;
}

export const suggestForFamily = async (
    familyId: string,
    request: BeachSuggestionsRequest,
    now: Date = new Date(),
): Promise<FamilySuggestions> => {
    const plan = await loadBeachPlan(familyId, now);
    const { context, criteria } = plan;
    const asked = request.date ? plan.allDays.find((assessment) => assessment.day.date === request.date) ?? null : null;
    const assessment = asked
        ?? plan.nextDay
        ?? daysStillToCome(plan.allDays, context.today, context.todayIsOver === true)[0]
        ?? null;

    const ideas = await ideasFor(familyId, {
        favourites: context.beaches,
        day: assessment?.day ?? null,
        language: request.language ?? 'en',
        vibe: request.vibe?.trim() || null,
    });
    const locals = await fetchBeachConditions(pointsOf(ideas.suggestions), now);
    const on = outlookDayOf(assessment, criteria, { today: context.today, locals }, !assessment || assessment.day.date === context.today);
    return {
        result: {
            date: assessment?.day.date ?? null,
            suggestions: ideas.suggestions
                .map((idea) => ({ ...idea, outlook: outlookFor({ ...idea, customLink: null }, on) }))
                .sort((a, b) => compareOutlooks(a.outlook, b.outlook)),
            source: ideas.source,
            aiStatus: ideas.aiStatus,
            model: ideas.model,
        },
        favourites: rankingFor(plan, assessment),
        dateOutOfReach: Boolean(request.date) && asked === null,
    };
};
