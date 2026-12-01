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

// ── Winged compass (Flights) ─────────────────────────────────────────────────
// A compass rose in a ring, borne on two raised wings: the household's way of
// reading the sky. Drawn for Circe; no pack icon combines the two.

type Point = { x: number; y: number };
const CENTRE: Point = { x: 256, y: 284 };
const fmt = (p: Point) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
const add = (p: Point, q: Point, k = 1): Point => ({ x: p.x + q.x * k, y: p.y + q.y * k });
const mid = (p: Point, q: Point): Point => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
const unit = (p: Point): Point => {
    const length = Math.hypot(p.x, p.y) || 1;
    return { x: p.x / length, y: p.y / length };
};

// The left wing; the right one is its mirror image. The leading edge rises
// from the ring to the wing tip, then the trailing edge comes back to the
// ring in six pointed flight feathers.
const WING_ROOT_TOP: Point = { x: 182, y: 256 };
const WING_ROOT_BOTTOM: Point = { x: 176, y: 318 };
const FEATHER_TIPS: Point[] = [
    { x: 30, y: 92 },
    { x: 20, y: 146 },
    { x: 30, y: 194 },
    { x: 52, y: 236 },
    { x: 86, y: 272 },
    { x: 126, y: 300 },
];
const NOTCH_DEPTH = 30;

const notches = FEATHER_TIPS.slice(0, -1).map((tip, i) => {
    const next = FEATHER_TIPS[i + 1];
    const along = unit({ x: next.x - tip.x, y: next.y - tip.y });
    // Into the wing: to the right of the trailing edge as it runs downward.
    const inward = { x: -along.y, y: along.x };
    return add(mid(tip, next), inward.x > 0 ? inward : { x: -inward.x, y: -inward.y }, NOTCH_DEPTH);
});

const WING_PATH = (() => {
    let d = `M${fmt(WING_ROOT_TOP)}C150 196 104 120 ${fmt(FEATHER_TIPS[0])}`;
    FEATHER_TIPS.forEach((tip, i) => {
        const notch = notches[i];
        if (!notch) return;
        const next = FEATHER_TIPS[i + 1];
        // Each feather: a gently rounded side into the notch, a straighter one out to the next tip.
        d += `Q${fmt(add(mid(tip, notch), unit({ x: tip.x - notch.x, y: notch.y - tip.y }), 7))} ${fmt(notch)}`;
        d += `Q${fmt(add(mid(notch, next), { x: -6, y: 2 }))} ${fmt(next)}`;
    });
    d += `Q150 316 ${fmt(WING_ROOT_BOTTOM)}Z`;
    return d;
})();

// Feather separations (cut out of the wing): a line from each notch back
// towards the root, and the curved edge of the coverts across them.
const WING_CUTS = [
    ...notches.map((notch, i) => {
        const towards = unit({ x: CENTRE.x - 40 - notch.x, y: CENTRE.y - 34 - notch.y });
        return `M${fmt(notch)}L${fmt(add(notch, towards, 46 + i * 4))}`;
    }),
    'M128 150Q92 236 150 300',
];

const star = (long: number, south: number, side: number, waist: number, turn = 0) => {
    const at = (radius: number, degrees: number) => {
        const a = ((degrees + turn - 90) * Math.PI) / 180;
        return fmt({ x: CENTRE.x + radius * Math.cos(a), y: CENTRE.y + radius * Math.sin(a) });
    };
    return `M${at(long, 0)}L${at(waist, 45)}L${at(side, 90)}L${at(waist, 135)}L${at(south, 180)}L${at(waist, 225)}L${at(side, 270)}L${at(waist, 315)}Z`;
};

const CARDINAL_STAR = star(176, 150, 60, 15);
const DIAGONAL_STAR = star(48, 48, 48, 11, 45);
const RING = `M${CENTRE.x - 84} ${CENTRE.y}a84 84 0 1 0 168 0a84 84 0 1 0 -168 0zM${CENTRE.x - 68} ${CENTRE.y}a68 68 0 1 0 136 0a68 68 0 1 0 -136 0z`;

/** A winged compass: a compass rose in a ring, borne on two raised wings. */
const WingedCompass: React.FC<{ id: string }> = ({ id }) => (
    <>
        <defs>
            {/* The wing, with its feathers parted and set back from the ring. */}
            <mask id={`${id}-wing`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                <rect width="512" height="512" fill="white" />
                {['', 'matrix(-1 0 0 1 512 0)'].map((transform) => (
                    <g key={transform || 'left'} transform={transform || undefined} fill="none" stroke="black" strokeWidth="7" strokeLinecap="round">
                        {WING_CUTS.map((d) => <path key={d} d={d} />)}
                    </g>
                ))}
                <circle cx={CENTRE.x} cy={CENTRE.y} r="96" fill="black" />
            </mask>
            {/* The ring passes behind the points of the rose. */}
            <mask id={`${id}-ring`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                <rect width="512" height="512" fill="white" />
                <path d={CARDINAL_STAR} fill="black" stroke="black" strokeWidth="18" strokeLinejoin="round" />
            </mask>
            {/* The pivot of the needle, and a gap between the two roses. */}
            <mask id={`${id}-rose`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                <rect width="512" height="512" fill="white" />
                <circle cx={CENTRE.x} cy={CENTRE.y} r="10" fill="black" />
            </mask>
            <mask id={`${id}-diagonal`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                <rect width="512" height="512" fill="white" />
                <path d={CARDINAL_STAR} fill="black" stroke="black" strokeWidth="12" strokeLinejoin="round" />
            </mask>
        </defs>
        <g mask={`url(#${id}-wing)`}>
            <path d={WING_PATH} />
            <path d={WING_PATH} transform="matrix(-1 0 0 1 512 0)" />
        </g>
        <path fillRule="evenodd" d={RING} mask={`url(#${id}-ring)`} />
        <path d={DIAGONAL_STAR} mask={`url(#${id}-diagonal)`} />
        <path d={CARDINAL_STAR} mask={`url(#${id}-rose)`} />
    </>
);

export const COMPOSED_EMBLEMS = {
    feastPlatter: FeastPlatter,
    wingedCompass: WingedCompass,
} satisfies Record<string, React.FC<{ id: string }>>;
