import React, { useId } from 'react';
import { EMBLEM_PATHS, type EmblemName as PackEmblemName } from '../../design/emblemPaths';
import { COMPOSED_EMBLEMS } from '../../design/emblemComposed';
import { cn } from '../../lib/utils';

/** A game-icons.net emblem, or one drawn for Circe (design/emblemComposed.tsx). */
export type EmblemName = PackEmblemName | keyof typeof COMPOSED_EMBLEMS;

const isComposed = (name: EmblemName): name is keyof typeof COMPOSED_EMBLEMS => name in COMPOSED_EMBLEMS;

export type EmblemProps = Omit<React.SVGProps<SVGSVGElement>, 'name'> & { name: EmblemName };

/**
 * A Circe section emblem: a mythic silhouette from game-icons.net, filled with
 * hearth gold (glowing gold in the dark theme, amber in the light one, see
 * `.emblem` in design/liquid-glass.css). Emblems mark sections (the More grid,
 * the home cards, the Kiosk panels); small utility and navigation icons stay
 * line icons.
 */
export const Emblem: React.FC<EmblemProps> = ({ name, className, ...props }) => {
    // Masks inside a drawn emblem need ids unique to this copy of it.
    const id = `emblem${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const Composed = isComposed(name) ? COMPOSED_EMBLEMS[name] : null;
    return (
        <svg viewBox="0 0 512 512" aria-hidden="true" focusable="false" className={cn('emblem', className)} {...props}>
            {Composed ? <Composed id={id} /> : EMBLEM_PATHS[name as PackEmblemName].map((d, i) => <path key={i} d={d} />)}
        </svg>
    );
};

/**
 * The gradients emblems are filled with, mounted once at the app root. Hidden
 * without display:none, which would stop some browsers painting them.
 */
export const EmblemDefs: React.FC = () => (
    <svg
        aria-hidden="true"
        focusable="false"
        style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
    >
        <defs>
            {/* Dark theme: molten hearth gold, brightest at the top like the icon's laurel. */}
            <linearGradient id="circe-emblem-gold" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#FFEDB8" />
                <stop offset="0.45" stopColor="#FFD166" />
                <stop offset="1" stopColor="#E39A22" />
            </linearGradient>
            {/* Light theme: deep amber, dark enough to read on lavender. */}
            <linearGradient id="circe-emblem-amber" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#B98326" />
                <stop offset="0.5" stopColor="#8A5A0E" />
                <stop offset="1" stopColor="#6B4409" />
            </linearGradient>
        </defs>
    </svg>
);

export default Emblem;
