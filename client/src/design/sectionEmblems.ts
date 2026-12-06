import type { EmblemName } from '../components/ui/Emblem';

/**
 * The emblem of each section of the app, by route. Mythic, a little magical,
 * and still readable at a glance: the cauldron is Recipes, the crystal ball is
 * the Kiosk (the household's scrying glass on the wall), the astrolabe is
 * Planning, and the shopping list is an old written scroll. Rendered with
 * <Emblem /> in hearth gold.
 */
export const SECTION_EMBLEMS: Record<string, EmblemName> = {
    '/': 'house',
    '/shopping': 'scrollQuill',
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
    // A winged compass (drawn for Circe, design/emblemComposed.tsx).
    '/flights': 'wingedCompass',
    // An open spellbook under the crescent (drawn for Circe): Circe Spells.
    '/spells': 'spellbook',
    // A lit oil lamp (drawn for Circe): the Smart Home page and Quick Controls.
    '/smart-home': 'oilLamp',
    // The sun rising over the horizon (drawn for Circe): the Morning Briefing.
    '/briefing': 'dawn',
    // A classical Roman hourglass (drawn for Circe): Daily Routines & Bins.
    '/routines': 'hourglass',
    '/integrations': 'linkedRings',
    '/settings': 'cog',
    '/kiosk': 'crystalBall',
};
