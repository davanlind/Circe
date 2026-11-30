import type { EmblemName } from './emblemPaths';

/**
 * The emblem of each section of the app, by route. Mythic, a little magical,
 * and still readable at a glance: the cauldron is Recipes, the crystal ball is
 * the Kiosk (the household's scrying glass on the wall), the astrolabe is
 * Planning. Rendered with <Emblem /> in hearth gold.
 */
export const SECTION_EMBLEMS: Record<string, EmblemName> = {
    '/': 'house',
    '/shopping': 'basket',
    '/tasks': 'scrollUnfurled',
    '/posts': 'quillInk',
    '/rewards': 'shinyPurse',
    '/calendar': 'calendar',
    '/planning': 'astrolabe',
    '/recipes': 'cauldron',
    '/meal-planning': 'hotMeal',
    '/pantry': 'amphora',
    '/budget': 'coins',
    '/family': 'familyHouse',
    '/integrations': 'linkedRings',
    '/settings': 'cog',
    '/kiosk': 'crystalBall',
};
