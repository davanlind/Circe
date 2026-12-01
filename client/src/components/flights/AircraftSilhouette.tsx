import React from 'react';
import type { AircraftCategory } from '@openfamily/shared';
import { cn } from '../../lib/utils';

/**
 * Aircraft seen from below, nose up (north), so that rotating the element by
 * the aircraft's track points it where it flies. Crisp filled silhouettes on a
 * 100 x 100 grid, painted with the hearth-gold `.emblem` fill like the section
 * emblems. One shape per category: a four-engine heavy, a twin-engine airliner,
 * a high-wing light aircraft and a helicopter.
 */

const HEAVY = (
    <>
        {/* Wide-body fuselage */}
        <path d="M50 2C54.5 2 56 8 56 15L56 79C56 86 53.5 93 50 98C46.5 93 44 86 44 79L44 15C44 8 45.5 2 50 2Z" />
        {/* Swept wings */}
        <path d="M44 35L3 61.5C1.6 62.4 1.4 64 1.6 65.6L2 67.4L44 55Z" />
        <path d="M56 35L97 61.5C98.4 62.4 98.6 64 98.4 65.6L98 67.4L56 55Z" />
        {/* Four engines, slung ahead of the wing */}
        <rect x="27.2" y="37.5" width="5.6" height="13" rx="2.6" />
        <rect x="14.2" y="45.5" width="5.2" height="12" rx="2.4" />
        <rect x="67.2" y="37.5" width="5.6" height="13" rx="2.6" />
        <rect x="80.6" y="45.5" width="5.2" height="12" rx="2.4" />
        {/* Tailplane */}
        <path d="M45 80L25.5 90.5L25.5 94L45 89Z" />
        <path d="M55 80L74.5 90.5L74.5 94L55 89Z" />
    </>
);

const NARROWBODY = (
    <>
        <path d="M50 4C53.6 4 55 9.5 55 16L55 80C55 86 52.8 92 50 96C47.2 92 45 86 45 80L45 16C45 9.5 46.4 4 50 4Z" />
        <path d="M45 39L7.5 57.6C6.2 58.3 6 59.6 6.2 61L6.6 63L45 53.5Z" />
        <path d="M55 39L92.5 57.6C93.8 58.3 94 59.6 93.8 61L93.4 63L55 53.5Z" />
        {/* Two engines */}
        <rect x="29.8" y="40" width="6" height="12.5" rx="2.8" />
        <rect x="64.2" y="40" width="6" height="12.5" rx="2.8" />
        <path d="M46 80.5L31 88.5L31 91.5L46 87.5Z" />
        <path d="M54 80.5L69 88.5L69 91.5L54 87.5Z" />
    </>
);

const LIGHT = (
    <>
        {/* Propeller disc edge-on, spinner, then the short fuselage */}
        <rect x="39" y="10.6" width="22" height="2.4" rx="1.2" />
        <path d="M50 12.5C54 12.5 55.5 16.5 55.5 22L54.2 46L51.6 86L48.4 86L45.8 46L44.5 22C44.5 16.5 46 12.5 50 12.5Z" />
        {/* Straight high wing with rounded tips */}
        <path d="M8 29.5L92 29.5C95 29.5 96.4 31.6 96.4 34.5C96.4 37.4 95 39.5 92 39.5L8 39.5C5 39.5 3.6 37.4 3.6 34.5C3.6 31.6 5 29.5 8 29.5Z" />
        {/* Tailplane */}
        <path d="M36 77.5L64 77.5C66.4 77.5 66.4 84.5 64 84.5L36 84.5C33.6 84.5 33.6 77.5 36 77.5Z" />
    </>
);

const HELICOPTER = (
    <>
        {/* The rotor's sweep: a faint disc, so the blades read as turning */}
        <circle cx="50" cy="40" r="38" fillOpacity="0.16" />
        {/* Four blades */}
        <path d="M48.6 40L48.6 3.5C48.6 2.6 51.4 2.6 51.4 3.5L51.4 40Z" />
        <path d="M48.6 40L48.6 76.5C48.6 77.4 51.4 77.4 51.4 76.5L51.4 40Z" />
        <path d="M50 38.6L13.5 38.6C12.6 38.6 12.6 41.4 13.5 41.4L50 41.4Z" />
        <path d="M50 38.6L86.5 38.6C87.4 38.6 87.4 41.4 86.5 41.4L50 41.4Z" />
        {/* Cabin, tail boom, tail rotor */}
        <ellipse cx="50" cy="44" rx="10.5" ry="15.5" />
        <path d="M48.4 57L51.6 57L51 91L49 91Z" />
        <rect x="42.5" y="84" width="15" height="3.2" rx="1.6" />
        <rect x="51.2" y="87.5" width="2.4" height="9" rx="1.2" />
    </>
);

const SHAPES: Record<AircraftCategory, React.ReactNode> = {
    heavy: HEAVY,
    narrowbody: NARROWBODY,
    light: LIGHT,
    helicopter: HELICOPTER,
    // Unidentified: drawn as the everyday airliner on the Flights page.
    unknown: NARROWBODY,
};

export interface AircraftSilhouetteProps extends Omit<React.SVGProps<SVGSVGElement>, 'children'> {
    category: AircraftCategory;
}

export const AircraftSilhouette: React.FC<AircraftSilhouetteProps> = ({ category, className, ...props }) => (
    <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false" className={cn('emblem', className)} {...props}>
        {SHAPES[category]}
    </svg>
);

export default AircraftSilhouette;
