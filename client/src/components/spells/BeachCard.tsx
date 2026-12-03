import React from 'react';
import { useTranslation } from 'react-i18next';
import { MapPin, Pencil, Trash2 } from 'lucide-react';
import { Button } from '../ui';
import type { RankedBeach } from '../../lib/spells';
import { BeachOutlookDetails } from './BeachOutlookDetails';

/**
 * One of the family's beaches, ranked for the day, with the real conditions at
 * the beach itself.
 */
export const BeachCard: React.FC<{
    ranked: RankedBeach;
    rank: number;
    onEdit: () => void;
    onDelete: () => void;
}> = ({ ranked, rank, onEdit, onDelete }) => {
    const { t } = useTranslation('spells');
    const { beach } = ranked;

    return (
        <li className="rounded-[1.1rem] border border-border bg-surface-2/30 p-4">
            <div className="flex items-start gap-3">
                <span className="w-7 shrink-0 pt-0.5 text-center font-serif text-h2 font-semibold tabular-nums text-hearth" aria-label={t('beach.rank', { rank })}>
                    {rank}
                </span>
                <div className="min-w-0 flex-1 pt-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                        <h3 className="font-serif text-body font-semibold text-foreground">{beach.name}</h3>
                        {beach.region && (
                            <span className="inline-flex items-center gap-1 text-caption text-muted-foreground">
                                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />{beach.region}
                            </span>
                        )}
                        {beach.createdBy && (
                            <span
                                className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-hearth/40 font-serif text-[0.65rem] font-semibold text-hearth"
                                title={t('status.addedBy', { name: beach.createdBy.name })}
                                aria-label={t('status.addedBy', { name: beach.createdBy.name })}
                            >
                                {beach.createdBy.initial}
                            </span>
                        )}
                    </div>
                </div>
                <div className="flex shrink-0 gap-0.5">
                    <Button variant="ghost" size="icon" className="h-11 w-11" onClick={onEdit} aria-label={t('beach.edit')}>
                        <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-11 w-11" onClick={onDelete} aria-label={t('beach.delete')}>
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>
            </div>

            {/* Indented under the name on a wide card, full width on a phone. */}
            <div className="mt-2 sm:pl-10">
                <BeachOutlookDetails
                    outlook={ranked}
                    facingDirection={beach.facingDirection}
                    popularityTier={beach.popularityTier}
                    customLink={beach.customLink}
                    epaSite={beach.epaSiteSlug}
                    onLocate={onEdit}
                >
                    {beach.vibeNotes && <p className="mt-3 text-caption italic text-foreground/85">{beach.vibeNotes}</p>}
                </BeachOutlookDetails>
            </div>
        </li>
    );
};

export default BeachCard;
