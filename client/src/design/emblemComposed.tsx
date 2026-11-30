import React from 'react';

/**
 * Emblems drawn for Circe where the game-icons.net pack has no fitting icon.
 * Same look as the pack: filled silhouettes on a 512 x 512 grid, painted with
 * the hearth-gold `.emblem` fill. Each one receives a unique id prefix for its
 * masks, since an emblem can appear several times on a page.
 */

// The drumstick lies on the plate: meat to the right, bone to the left.
const LEG = 'translate(-68 -112) scale(1.16)';

const Leg: React.FC = () => (
    <>
        <path d="M206 318C232 258 318 214 392 226C456 236 482 300 446 346C410 392 300 384 206 318Z" />
        <path d="M214 306L106 330L110 352L218 332Z" />
        <circle cx="98" cy="322" r="20" />
        <circle cx="104" cy="358" r="20" />
    </>
);

/** A feast platter: a roast chicken leg with a bite out of it, resting on a plate. */
const FeastPlatter: React.FC<{ id: string }> = ({ id }) => (
    <>
        <defs>
            {/* The bite: a scalloped hole out of the top of the meat, and a
                glassy sheen line along its underside. */}
            <mask id={`${id}-leg`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                <rect width="512" height="512" fill="white" />
                <g transform={LEG} fill="black">
                    <circle cx="318" cy="220" r="32" />
                    <circle cx="358" cy="208" r="29" />
                    <circle cx="284" cy="240" r="25" />
                    <path d="M292 350C352 368 414 352 446 306" fill="none" stroke="black" strokeWidth="11" strokeLinecap="round" />
                </g>
            </mask>
            {/* A thin gap in the plate around the leg, so the leg sits on it. */}
            <mask id={`${id}-plate`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                <rect width="512" height="512" fill="white" />
                <g transform={LEG} fill="black" stroke="black" strokeWidth="22" strokeLinejoin="round">
                    <Leg />
                </g>
            </mask>
        </defs>
        <g mask={`url(#${id}-plate)`}>
            <path fillRule="evenodd" d="M16 364a240 68 0 1 0 480 0a240 68 0 1 0 -480 0zM48 356a208 50 0 1 0 416 0a208 50 0 1 0 -416 0z" />
            <path d="M78 362a178 36 0 1 0 356 0a178 36 0 1 0 -356 0z" />
        </g>
        <g mask={`url(#${id}-leg)`}>
            <g transform={LEG}>
                <Leg />
            </g>
        </g>
    </>
);

export const COMPOSED_EMBLEMS = {
    feastPlatter: FeastPlatter,
} satisfies Record<string, React.FC<{ id: string }>>;
