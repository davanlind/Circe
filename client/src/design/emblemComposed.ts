import { EMBLEM_PATHS } from './emblemPaths';

/** One shape of an emblem, on the same 512 x 512 grid as EMBLEM_PATHS. */
export interface EmblemPart {
    d: string;
    transform?: string;
    fillRule?: 'evenodd';
}

const FEAST_LEG = 'translate(262 250) rotate(22) scale(0.8) translate(-256 -256)';

/**
 * Emblems composed for Circe where game-icons.net has no single icon. They
 * adapt game-icons.net shapes (CC BY 3.0, credited in README.md), so say what
 * was changed when adding one.
 */
export const COMPOSED_EMBLEMS: Record<'feastPlatter', EmblemPart[]> = {
    /**
     * A platter from a feast: game-icons.net "chicken-leg", scaled and turned to
     * rest on a footed platter drawn for Circe (rim, well and foot).
     */
    feastPlatter: [
        { d: 'M20 370a236 66 0 1 0 472 0a236 66 0 1 0 -472 0zM50 362a206 48 0 1 0 412 0a206 48 0 1 0 -412 0z', fillRule: 'evenodd' },
        { d: 'M80 368a176 34 0 1 0 352 0a176 34 0 1 0 -352 0z' },
        { d: 'M190 422h132l-18 40h-96z' },
        ...EMBLEM_PATHS.chickenLeg.map((d) => ({ d, transform: FEAST_LEG })),
    ],
};
