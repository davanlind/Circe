import React, { useId } from 'react';
import type { AircraftCategory } from '@openfamily/shared';

/**
 * The aircraft of the flyover overlay: minimalist outlines (fill="none"), seen
 * from below with the nose up (north), so rotating them by the live heading
 * points them where they fly. Drawn on a 64 x 64 grid with a hairline hearth
 * stroke that stays crisp at any size (non-scaling stroke), over a soft dark
 * casing so the line reads on top of glass cards, photos and text alike.
 *
 * Five outlines: a twin-jet airliner, a four-engine heavy, a light propeller
 * plane, a helicopter (its rotor turns gently) and a plain arrowhead for an
 * aircraft nobody could identify. Jets trail a faint animated contrail from
 * their engines (FlyoverContrail).
 */

export type OutlineKind = 'jet' | 'heavy' | 'prop' | 'helicopter' | 'unknown';

export const outlineKind = (category: AircraftCategory): OutlineKind => {
    switch (category) {
        case 'heavy': return 'heavy';
        case 'narrowbody': return 'jet';
        case 'light': return 'prop';
        case 'helicopter': return 'helicopter';
        default: return 'unknown';
    }
};

export const hasContrail = (kind: OutlineKind): boolean => kind === 'jet' || kind === 'heavy';

/** Where each engine sits on the 64 grid (x), and where its trail starts behind the wing (y below the centre). */
const ENGINES: Partial<Record<OutlineKind, Array<{ x: number; y: number }>>> = {
    jet: [{ x: 21.4, y: 3.5 }, { x: 42.6, y: 3.5 }],
    heavy: [{ x: 12.6, y: 6 }, { x: 21.8, y: 3.3 }, { x: 42.2, y: 3.3 }, { x: 51.4, y: 6 }],
};

const JET = (
    <>
        <path d="M32 3.5C34.1 3.5 35.1 6.6 35.1 10.6L35.1 24.6L58.6 36.4L58.6 39.4L35.1 33.6L35.1 48.8L43.4 54.4L43.4 56.9L34.3 55.4L33.1 60.6L30.9 60.6L29.7 55.4L20.6 56.9L20.6 54.4L28.9 48.8L28.9 33.6L5.4 39.4L5.4 36.4L28.9 24.6L28.9 10.6C28.9 6.6 29.9 3.5 32 3.5Z" />
        <rect x="41.1" y="26.4" width="3" height="6.4" rx="1.5" />
        <rect x="19.9" y="26.4" width="3" height="6.4" rx="1.5" />
    </>
);

const HEAVY = (
    <>
        <path d="M32 2.5C34.5 2.5 35.6 6 35.6 10.5L35.6 23.5L61 37.5L61 40.8L35.6 33.2L35.6 49L45 55L45 57.6L34.8 56L33.3 61.5L30.7 61.5L29.2 56L19 57.6L19 55L28.4 49L28.4 33.2L3 40.8L3 37.5L28.4 23.5L28.4 10.5C28.4 6 29.5 2.5 32 2.5Z" />
        <rect x="40.7" y="25.4" width="3" height="6.2" rx="1.5" />
        <rect x="49.9" y="30.6" width="2.8" height="5.6" rx="1.4" />
        <rect x="20.3" y="25.4" width="3" height="6.2" rx="1.5" />
        <rect x="11.3" y="30.6" width="2.8" height="5.6" rx="1.4" />
    </>
);

const PROP = (
    <>
        <path d="M32 9.5C33.9 9.5 34.9 11.2 34.9 13.8L34.9 22L58.5 22C60 22 60.8 23 60.8 24.6L60.8 27.4C60.8 29 60 30 58.5 30L34.9 30L33.6 49L42.6 49.8C43.6 49.9 44.1 50.6 44.1 51.6L44.1 53.1C44.1 54.1 43.6 54.6 42.6 54.6L33.1 54.6L32.7 58.8L31.3 58.8L30.9 54.6L21.4 54.6C20.4 54.6 19.9 54.1 19.9 53.1L19.9 51.6C19.9 50.6 20.4 49.9 21.4 49.8L30.4 49L29.1 30L5.5 30C4 30 3.2 29 3.2 27.4L3.2 24.6C3.2 23 4 22 5.5 22L29.1 22L29.1 13.8C29.1 11.2 30.1 9.5 32 9.5Z" />
        {/* Propeller, edge on, and its spinner */}
        <path d="M23 6.6L41 6.6M32 6.6L32 9.5" />
    </>
);

const HELICOPTER = (
    <>
        {/* Tail boom, tailplane and tail rotor */}
        <path d="M30.7 36L31.3 56.8L32.7 56.8L33.3 36M27.2 52.4L36.8 52.4M34.8 53L34.8 60.4" />
        {/* Cabin */}
        <ellipse cx="32" cy="27" rx="6.6" ry="9.6" />
        {/* The rotor's sweep, then the blades, which turn */}
        <circle className="flyover-rotor-disc" cx="32" cy="27" r="21" />
        <g className="flyover-rotor-blades">
            <path d="M17.2 12.2L46.8 41.8M46.8 12.2L17.2 41.8" />
            <circle cx="32" cy="27" r="1.6" />
        </g>
    </>
);

const UNKNOWN = <path d="M32 6L50.5 55L32 45.5L13.5 55Z" />;

const SHAPES: Record<OutlineKind, React.ReactNode> = {
    jet: JET,
    heavy: HEAVY,
    prop: PROP,
    helicopter: HELICOPTER,
    unknown: UNKNOWN,
};

/** The outline itself: a casing stroke under the hearth line, both unfilled. */
export const AircraftOutline: React.FC<{ kind: OutlineKind }> = ({ kind }) => (
    <svg viewBox="0 0 64 64" className="flyover-outline" aria-hidden="true" focusable="false">
        <g className="flyover-outline-casing" fill="none">{SHAPES[kind]}</g>
        <g className="flyover-outline-line" fill="none">{SHAPES[kind]}</g>
    </svg>
);

/**
 * The vapour trail behind a jet's engines: three plane-lengths long, fading
 * from the engine to nothing, with a slow drift of brighter puffs flowing
 * backwards (still under reduced motion: no drift).
 */
export const FlyoverContrail: React.FC<{ kind: OutlineKind }> = ({ kind }) => {
    // useId() may contain characters that url(#…) does not accept (":", "«»").
    const id = useId().replace(/[^A-Za-z0-9_-]/g, '');
    const engines = ENGINES[kind];
    if (!engines) return null;
    return (
        <svg viewBox="0 0 64 192" className="flyover-contrail" aria-hidden="true" focusable="false" preserveAspectRatio="none">
            <defs>
                <linearGradient id={`trail-${id}`} x1="0" y1="0" x2="0" y2="192" gradientUnits="userSpaceOnUse">
                    <stop offset="0" stopColor="currentColor" stopOpacity="0.8" />
                    <stop offset="0.45" stopColor="currentColor" stopOpacity="0.3" />
                    <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
            </defs>
            {engines.map((engine) => (
                <g key={engine.x} stroke={`url(#trail-${id})`} fill="none" strokeLinecap="round">
                    <path className="flyover-contrail-haze" d={`M${engine.x} ${engine.y}L${engine.x} 190`} />
                    <path className="flyover-contrail-puffs" d={`M${engine.x} ${engine.y}L${engine.x} 190`} />
                </g>
            ))}
        </svg>
    );
};

export default AircraftOutline;
