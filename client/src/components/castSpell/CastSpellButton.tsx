import React from 'react';
import { useTranslation } from 'react-i18next';
import { useCastSpell } from '../../contexts/CastSpellContext';
import { cn } from '../../lib/utils';
import { Emblem } from '../ui/Emblem';

/**
 * The way into Cast a Spell, on every page and on the Kiosk: a floating glass
 * button rimmed and lit by the hearth, with Circe's rod. It only places itself
 * by the classes it is given (the floating stack of Layout, a corner of the
 * Kiosk).
 */
export const CastSpellButton: React.FC<{ className?: string; onOpen?: () => void }> = ({ className, onOpen }) => {
    const { t } = useTranslation('castSpell');
    const { open, setOpen, pending } = useCastSpell();
    return (
        <button
            type="button"
            onClick={() => {
                onOpen?.();
                setOpen(true);
            }}
            aria-label={t('open')}
            title={t('title')}
            aria-haspopup="dialog"
            aria-expanded={open}
            // Still answering with the drawer closed: the button keeps its glow going.
            data-active={open || pending ? 'true' : 'false'}
            className={cn('spell-fab focus-circe-gold flex h-[3.75rem] w-[3.75rem] shrink-0 items-center justify-center', className)}
        >
            <Emblem name="circeRod" className="icon-glow h-8 w-8" />
        </button>
    );
};

export default CastSpellButton;
