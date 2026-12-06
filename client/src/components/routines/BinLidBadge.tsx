import React from 'react';
import { useTranslation } from 'react-i18next';
import { BIN_LID_STYLES, type BinLidColor } from '../../lib/routines';
import { cn } from '../../lib/utils';

/**
 * Compact council wheelie-bin badge showing a coloured lid cap (red/yellow/green/purple),
 * accessible colour text, and bin name.
 */
export const BinLidBadge: React.FC<{
    name: string;
    lidColor: BinLidColor;
    size?: 'sm' | 'md';
    showColorLabel?: boolean;
    className?: string;
}> = ({ name, lidColor, size = 'md', showColorLabel = true, className }) => {
    const { t } = useTranslation('routines');
    const style = BIN_LID_STYLES[lidColor];
    const compact = size === 'sm';

    return (
        <span
            className={cn(
                'inline-flex items-center gap-2 rounded-full border font-medium',
                compact ? 'px-2.5 py-1' : 'px-3 py-1.5',
                style.border,
                style.bg,
                className,
            )}
        >
            <svg
                viewBox="0 0 24 24"
                aria-hidden="true"
                className={compact ? 'h-4 w-4 shrink-0' : 'h-5 w-5 shrink-0'}
            >
                {/* Coloured lid */}
                <path
                    d="M6 7h12l-1-2.5H7L6 7zM5 7.5h14v2H5v-2z"
                    fill={style.hex}
                />
                {/* Neutral wheelie body */}
                <path
                    d="M6.5 10.5h11l-1 9.5a1 1 0 0 1-1 .9H8.5a1 1 0 0 1-1-.9l-1-9.5z"
                    fill="currentColor"
                    fillOpacity="0.28"
                    stroke="currentColor"
                    strokeOpacity="0.55"
                    strokeWidth="1.2"
                />
                <circle cx="9" cy="21" r="1.4" fill="currentColor" fillOpacity="0.7" />
                <circle cx="15" cy="21" r="1.4" fill="currentColor" fillOpacity="0.7" />
            </svg>
            <span className={`truncate text-foreground ${compact ? 'text-caption' : 'text-body font-semibold'}`}>
                {name}
            </span>
            {showColorLabel && (
                <span className={`shrink-0 font-semibold ${compact ? 'text-micro' : 'text-caption'} ${style.text}`}>
                    {t(`bins.colors.${lidColor}`)}
                </span>
            )}
        </span>
    );
};

export default BinLidBadge;
