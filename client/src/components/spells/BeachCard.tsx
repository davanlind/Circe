import React from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, MapPin, Pencil, Trash2, Waves } from 'lucide-react';
import { Badge, Button } from '../ui';
import { formatHour } from '../../i18n/format';
import { cn } from '../../lib/utils';
import { SHELTER_TONE, type CrowdLevel, type RankedBeach, type WaterQualityStatus } from '../../lib/spells';

const CROWD_VARIANT: Record<CrowdLevel, 'success' | 'primary' | 'warning' | 'danger'> = {
    quiet: 'success',
    moderate: 'primary',
    busy: 'warning',
    packed: 'danger',
};

const hourOf = (hour: number): string => {
    const date = new Date();
    date.setHours(hour, 0, 0, 0);
    return formatHour(date);
};

const linkClass = 'inline-flex min-h-[2.25rem] items-center gap-1.5 rounded-pill border border-border px-3 py-1.5 text-caption font-medium text-foreground transition-colors hover:border-hearth/50 hover:text-hearth focus-circe-gold';

/** The water quality badge: the 48-hour post-rain caution, or the dry-spell reminder to check the EPA. */
export const WaterBadge: React.FC<{ status: WaterQualityStatus; className?: string }> = ({ status, className }) => {
    const { t } = useTranslation('spells');
    return (
        <Badge variant={status === 'post_rain_caution' ? 'warning' : 'default'} className={cn('whitespace-normal', className)}>
            <Waves className="mr-1 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {t(`water.${status}`)}
        </Badge>
    );
};

/**
 * One of the family's beaches, ranked for the day: how it sits in the wind,
 * the expected crowd and its quietest hours, the water badge, and the EPA
 * Beach Report and Google Maps (live Popular Times) one tap away.
 */
export const BeachCard: React.FC<{
    ranked: RankedBeach;
    rank: number;
    water: WaterQualityStatus | null;
    onEdit: () => void;
    onDelete: () => void;
}> = ({ ranked, rank, water, onEdit, onDelete }) => {
    const { t } = useTranslation('spells');
    const { beach, shelter, crowd, quietWindow } = ranked;
    const ownLink = beach.customLink && beach.customLink !== ranked.epaUrl ? beach.customLink : null;

    return (
        <li className="rounded-[1.1rem] border border-border bg-surface-2/30 p-4">
            <div className="flex items-start gap-3">
                <span className="w-7 shrink-0 pt-0.5 text-center font-serif text-h2 font-semibold tabular-nums text-hearth" aria-label={t('beach.rank', { rank })}>
                    {rank}
                </span>
                <div className="min-w-0 flex-1 pt-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                        <h4 className="font-serif text-body font-semibold text-foreground">{beach.name}</h4>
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
                    <Button variant="ghost" size="icon" onClick={onEdit} aria-label={t('beach.edit')}>
                        <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={onDelete} aria-label={t('beach.delete')}>
                        <Trash2 className="h-4 w-4" />
                    </Button>
                </div>
            </div>

            {/* Indented under the name on a wide card, full width on a phone. */}
            <div className="mt-2 sm:pl-10">
                <div className="flex flex-wrap gap-1.5">
                    <Badge>{t('beach.faces', { dir: t(`compassShort.${beach.facingDirection}`) })}</Badge>
                    <Badge className={shelter ? SHELTER_TONE[shelter] : undefined}>{t(`shelter.${shelter ?? 'unknown'}`)}</Badge>
                    <Badge variant={CROWD_VARIANT[crowd]}>{t('crowd.badge', { level: t(`crowd.${crowd}`) })}</Badge>
                    {/* The water badge of the day is at the top of the panel; a
                        beach card repeats it only when it is a caution. */}
                    {water === 'post_rain_caution' && <WaterBadge status={water} />}
                    <Badge variant="secondary">{t(`tiers.${beach.popularityTier}`)}</Badge>
                </div>

                <p className="mt-2 text-caption text-muted-foreground">
                    {quietWindow.anyTime || quietWindow.beforeHour === null || quietWindow.afterHour === null
                        ? t('beach.quietAnyTime')
                        : t('beach.quietWindow', { before: hourOf(quietWindow.beforeHour), after: hourOf(quietWindow.afterHour) })}
                </p>
                {beach.vibeNotes && <p className="mt-1 text-caption italic text-foreground/85">{beach.vibeNotes}</p>}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                    <a href={ranked.epaUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
                        {t('beach.epa')} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                    <a href={ranked.mapsUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
                        {t('beach.maps')} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                    {ownLink && (
                        <a href={ownLink} target="_blank" rel="noopener noreferrer" className={linkClass}>
                            {t('beach.link')} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        </a>
                    )}
                    {beach.epaSiteSlug && <span className="text-micro text-muted-foreground">{t('beach.epaSite', { site: beach.epaSiteSlug })}</span>}
                </div>
            </div>
        </li>
    );
};

export default BeachCard;
