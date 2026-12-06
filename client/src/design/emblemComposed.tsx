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

// ── Spellbook (Circe Spells) ─────────────────────────────────────────────
// An open book under the icon's crescent: the household's spellbook. The
// written lines and the crescent's hollow are cut out with masks, so the
// emblem stays one gold silhouette.

const PAGE_LINES = [232, 268, 304, 340, 376];

const Spellbook: React.FC<{ id: string }> = ({ id }) => (
    <>
        <defs>
            <mask id={`${id}-pages`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                <rect width="512" height="512" fill="white" />
                <g fill="none" stroke="black" strokeWidth="9" strokeLinecap="round">
                    {PAGE_LINES.map((y, i) => (
                        <React.Fragment key={y}>
                            <path d={`M84 ${y}C140 ${y - 10} 196 ${y - 6} ${i === PAGE_LINES.length - 1 ? 168 : 226} ${y + (i === PAGE_LINES.length - 1 ? -4 : 8)}`} />
                            <path d={`M${i === 1 ? 344 : 286} ${y + (i === 1 ? -4 : 8)}C316 ${y - 6} 372 ${y - 10} 428 ${y}`} />
                        </React.Fragment>
                    ))}
                </g>
            </mask>
            <mask id={`${id}-moon`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                <rect width="512" height="512" fill="white" />
                <circle cx="284" cy="86" r="50" fill="black" />
            </mask>
        </defs>
        {/* The cover, a thin band under the pages. */}
        <path d="M36 188L36 442C130 426 208 434 256 468C304 434 382 426 476 442L476 188L464 188L464 430C382 416 306 422 256 452C206 422 130 416 48 430L48 188Z" />
        <g mask={`url(#${id}-pages)`}>
            <path d="M248 196C204 168 132 160 56 176L56 420C132 404 204 412 248 440Z" />
            <path d="M264 196C308 168 380 160 456 176L456 420C380 404 308 412 264 440Z" />
        </g>
        <circle cx="256" cy="106" r="58" mask={`url(#${id}-moon)`} />
    </>
);

// ── Sun over the waves (Next Good Beach Day) ─────────────────────────────

const SUN: Point = { x: 256, y: 188 };
const SUN_RAYS = Array.from({ length: 9 }, (_, i) => {
    const angle = (i * 22.5 * Math.PI) / 180;
    const dir: Point = { x: Math.cos(angle), y: -Math.sin(angle) };
    const across: Point = { x: Math.sin(angle), y: Math.cos(angle) };
    const base = add(SUN, dir, 94);
    return `M${fmt(add(base, across, 11))}L${fmt(add(SUN, dir, 138))}L${fmt(add(base, across, -11))}Z`;
});

const SunOverWaves: React.FC = () => (
    <>
        <circle cx={SUN.x} cy={SUN.y} r="74" />
        {SUN_RAYS.map((d) => <path key={d} d={d} />)}
        <path d="M16 306Q76 270 136 306T256 306T376 306T496 306L496 346Q436 382 376 346T256 346T136 346T16 346Z" />
        <path d="M16 378Q76 342 136 378T256 378T376 378T496 378L496 418Q436 454 376 418T256 418T136 418T16 418Z" />
    </>
);

// ── Circe's rod (Cast a Spell) ───────────────────────────────────────────
// The staff the enchantress of the Odyssey touches her guests with: a plain
// turned rod with bound grip and pommel, and one star of hearth light struck
// at its tip. The only wand in Circe: it marks Cast a Spell and nothing else.

const glint = (x: number, y: number, r: number): string => {
    const k = r * 0.13;
    return `M${x} ${y - r}Q${x + k} ${y - k} ${x + r} ${y}Q${x + k} ${y + k} ${x} ${y + r}Q${x - k} ${y + k} ${x - r} ${y}Q${x - k} ${y - k} ${x} ${y - r}Z`;
};

const CirceRod: React.FC<{ id: string }> = ({ id }) => (
    <>
        <defs>
            {/* The bindings of the grip, and a sheen down the length of the rod. */}
            <mask id={`${id}-rod`} maskUnits="userSpaceOnUse" x="-64" y="-64" width="640" height="640">
                <rect x="-64" y="-64" width="640" height="640" fill="white" />
                <g fill="none" stroke="black" strokeWidth="9">
                    <path d="M224 366H288M224 392H288M224 450H288" />
                </g>
                <path d="M250 246L247 348" fill="none" stroke="black" strokeWidth="6" strokeLinecap="round" />
            </mask>
        </defs>
        <g transform="rotate(42 256 256)">
            <g mask={`url(#${id}-rod)`}>
                <path d="M244 208Q256 198 268 208L276 366L281 452L231 452L236 366Z" />
                <path d="M256 448a30 30 0 1 0 0.01 0z" />
            </g>
            <path d={glint(256, 98, 112)} />
        </g>
        <path d={glint(146, 118, 50)} />
        <path d={glint(424, 322, 40)} />
    </>
);

// Oil lamp (Smart Home): the terracotta lamp of a Roman house, lit. Every light
// in the home answers to it.

const LAMP_FLAME: Point = { x: 112, y: 186 };
const LAMP_RAYS = [-146, -118, -90, -62, -34].map((degrees) => {
    const angle = (degrees * Math.PI) / 180;
    const dir: Point = { x: Math.cos(angle), y: Math.sin(angle) };
    const across: Point = { x: -dir.y, y: dir.x };
    const base = add(LAMP_FLAME, dir, 102);
    return `M${fmt(add(base, across, 8))}L${fmt(add(LAMP_FLAME, dir, 134))}L${fmt(add(base, across, -8))}Z`;
});

const OilLamp: React.FC<{ id: string }> = ({ id }) => (
    <>
        <defs>
            {/* The heart of the flame, and the filling hole and sheen of the bowl. */}
            <mask id={`${id}-lamp`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                <rect width="512" height="512" fill="white" />
                <path d="M114 262C92 240 96 214 116 190C136 214 138 242 114 262Z" fill="black" />
                <path d="M176 372C214 410 300 416 358 384" fill="none" stroke="black" strokeWidth="11" strokeLinecap="round" />
                <path d="M196 326H372" fill="none" stroke="black" strokeWidth="10" strokeLinecap="round" />
            </mask>
        </defs>
        {LAMP_RAYS.map((d) => <path key={d} d={d} />)}
        <g mask={`url(#${id}-lamp)`}>
            <path d="M112 282C58 250 62 204 92 170C106 152 110 130 104 104C150 132 170 178 164 222C160 252 142 274 112 282Z" />
            <path d="M74 300Q112 286 150 302C184 314 206 292 236 284Q240 262 270 262Q300 262 304 284C362 292 400 316 400 346C400 396 340 426 272 426C190 426 148 388 110 344Q84 322 74 300Z" />
            <path d="M206 438L338 438L364 474L180 474Z" />
        </g>
        <path fillRule="evenodd" d="M392 262a58 58 0 1 1 8 112L404 344a28 28 0 1 0 -14 -50Z" />
    </>
);

// ── Dawn (Morning Briefing) ──────────────────────────────────────────────
// The sun half risen over the horizon, its rays fanned above, the horizon
// fading in three bars below, and the morning star still bright in the
// corner: the day, read before it begins.

const DAWN: Point = { x: 256, y: 318 };
const DAWN_RAYS = Array.from({ length: 9 }, (_, i) => {
    const angle = ((10 + i * 20) * Math.PI) / 180;
    const dir: Point = { x: Math.cos(angle), y: -Math.sin(angle) };
    const across: Point = { x: Math.sin(angle), y: Math.cos(angle) };
    const base = add(DAWN, dir, 120);
    const length = i % 2 === 0 ? 176 : 156;
    return `M${fmt(add(base, across, 12))}L${fmt(add(DAWN, dir, length))}L${fmt(add(base, across, -12))}Z`;
});

const Dawn: React.FC = () => (
    <>
        <path d={`M${DAWN.x - 100} ${DAWN.y}a100 100 0 0 1 200 0Z`} />
        {DAWN_RAYS.map((d) => <path key={d} d={d} />)}
        <path d="M24 338H488a12 12 0 0 1 0 24H24a12 12 0 0 1 0 -24Z" />
        <path d="M92 392H420a10 10 0 0 1 0 20H92a10 10 0 0 1 0 -20Z" />
        <path d="M164 440H348a8 8 0 0 1 0 16H164a8 8 0 0 1 0 -16Z" />
        <path d={glint(430, 74, 46)} />
    </>
);

// ── Hourglass (Daily Routines & Bins) ────────────────────────────────────────
// A classical Roman hourglass: the household's daily rhythm and turning tide.

const Hourglass: React.FC<{ id: string }> = ({ id }) => (
    <>
        <defs>
            <mask id={`${id}-glass`} maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512">
                <rect width="512" height="512" fill="white" />
                {/* Hollow out upper & lower bulb interiors so the sand and glass ring read cleanly. */}
                <path d="M158 106H354C350 174 304 218 266 244H246C208 218 162 174 158 106Z" fill="black" />
                <path d="M158 406H354C350 338 304 294 266 268H246C208 294 162 338 158 406Z" fill="black" />
            </mask>
        </defs>
        {/* Top and bottom frame caps + slender side pillars. */}
        <rect x="108" y="48" width="296" height="28" rx="14" />
        <rect x="108" y="436" width="296" height="28" rx="14" />
        <rect x="128" y="72" width="18" height="368" rx="9" />
        <rect x="366" y="72" width="18" height="368" rx="9" />
        {/* Glass vessel outline. */}
        <path
            mask={`url(#${id}-glass)`}
            d="M140 88H372C368 176 312 228 272 256C312 284 368 336 372 424H140C144 336 200 284 240 256C200 228 144 176 140 88Z"
        />
        {/* Settling sand in upper and lower bulbs + thin falling stream. */}
        <path d="M174 148H338C324 190 290 220 264 236H248C222 220 188 190 174 148Z" />
        <path d="M170 398C194 344 230 324 256 324C282 324 318 344 342 398Z" />
        <rect x="250" y="246" width="12" height="84" rx="6" />
    </>
);

export const COMPOSED_EMBLEMS = {
    feastPlatter: FeastPlatter,
    wingedCompass: WingedCompass,
    spellbook: Spellbook,
    sunOverWaves: SunOverWaves,
    circeRod: CirceRod,
    oilLamp: OilLamp,
    dawn: Dawn,
    hourglass: Hourglass,
} satisfies Record<string, React.FC<{ id: string }>>;
