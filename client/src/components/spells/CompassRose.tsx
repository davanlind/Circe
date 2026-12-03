import React from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/utils';
import type { CompassPoint } from '../../lib/spells';

// The eight directions laid out like a compass rose: N at the top.
const ROSE: Array<CompassPoint | null> = ['NW', 'N', 'NE', 'W', null, 'E', 'SW', 'S', 'SE'];

/** The way a beach looks out to sea. Nothing is chosen while nobody knows. */
export const CompassRose: React.FC<{
    value: CompassPoint | null;
    onChange: (point: CompassPoint) => void;
    label: string;
    disabled?: boolean;
}> = ({ value, onChange, label, disabled }) => {
    const { t } = useTranslation('spells');
    return (
        <div role="radiogroup" aria-label={label} className="grid w-[9.5rem] grid-cols-3 gap-1">
            {ROSE.map((point, index) => (point ? (
                <button
                    key={point}
                    type="button"
                    role="radio"
                    aria-checked={value === point}
                    disabled={disabled}
                    onClick={() => onChange(point)}
                    className={cn(
                        'h-11 rounded-input border text-caption font-semibold transition-colors focus-circe-gold',
                        value === point
                            ? 'border-hearth/60 bg-hearth/15 text-hearth'
                            : 'border-border text-muted-foreground hover:bg-surface-2/60',
                    )}
                >
                    {t(`compassShort.${point}`)}
                </button>
            ) : (
                <span key={`centre-${index}`} className="flex h-11 items-center justify-center text-micro text-muted-foreground" aria-hidden="true">·</span>
            )))}
        </div>
    );
};

export default CompassRose;
