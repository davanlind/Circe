import React from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Settings2, Trash2, Undo2 } from 'lucide-react';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { formatHouseholdClock, type BinNightSummary, type UpcomingBinCollection } from '../../lib/routines';
import { longDay } from '../../lib/spells';
import { cn } from '../../lib/utils';
import { MemberBadge } from '../notes/MemberBadge';
import { BinLidBadge } from './BinLidBadge';

export interface BinNightBannerProps {
    binNight: BinNightSummary;
    followingBinNight?: UpcomingBinCollection | null;
    variant: 'page' | 'kiosk';
    busy?: boolean;
    onToggleBinsOut: (collectionDate: string, binsOut: boolean) => void;
    onManageBins?: () => void;
}

/**
 * Highlights which council bins go out next, escalating to prominent "Tonight"
 * emphasis the evening before collection day with a one-tap Bins Out check-off.
 */
export const BinNightBanner: React.FC<BinNightBannerProps> = ({
    binNight,
    followingBinNight,
    variant,
    busy = false,
    onToggleBinsOut,
    onManageBins,
}) => {
    const { t } = useTranslation(['routines', 'kiosk']);
    const units = useUnits();
    const isKiosk = variant === 'kiosk';
    const isTonightEvening = binNight.phase === 'tonight_evening' && !binNight.binsOut;
    const isImmediate =
        binNight.phase === 'tonight_evening'
        || binNight.phase === 'tonight'
        || binNight.phase === 'tomorrow_night'
        || binNight.phase === 'collection_today';

    const headline = (() => {
        switch (binNight.phase) {
            case 'collection_today':
                return t('routines:bins.phase.collectionToday');
            case 'tonight_evening':
            case 'tonight':
                return t('routines:bins.phase.tonight');
            case 'tomorrow_night':
                return t('routines:bins.phase.tomorrowNight');
            case 'upcoming':
                return t('routines:bins.phase.upcoming');
        }
    })();

    // On Kiosk when bin night is 3+ days away and not checked out, keep it a slim 1-line strip.
    if (isKiosk && !isImmediate && !binNight.binsOut) {
        return (
            <div
                className="bin-night-card flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                data-inset="true"
                data-phase={binNight.phase}
                data-done="false"
            >
                <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                    <span className="inline-flex items-center gap-1.5 text-caption font-semibold text-muted-foreground">
                        <Trash2 className="h-4 w-4 text-hearth" aria-hidden="true" />
                        {t('routines:bins.kioskNext', { day: longDay(binNight.collectionDate) })}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {binNight.bins.map((bin) => (
                            <BinLidBadge key={bin.id} name={bin.name} lidColor={bin.lidColor} size="sm" showColorLabel={false} />
                        ))}
                    </div>
                </div>
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => onToggleBinsOut(binNight.collectionDate, true)}
                    className="focus-circe-gold inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-border-strong bg-surface-2/70 px-4 text-caption font-semibold text-foreground transition-colors hover:bg-surface-2 disabled:opacity-50"
                >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    {t('routines:bins.markOut')}
                </button>
            </div>
        );
    }

    const doneTime = formatHouseholdClock(binNight.completedLocalTime, units.clock);

    return (
        <section
            aria-label={t('routines:bins.title')}
            className={cn(
                'bin-night-card p-5',
                isKiosk ? 'lg:p-5' : 'glass-card sm:p-6',
                isTonightEvening && 'pl-6 sm:pl-7',
            )}
            data-inset={isKiosk ? 'true' : undefined}
            data-phase={binNight.phase}
            data-done={binNight.binsOut ? 'true' : 'false'}
        >
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                        {isTonightEvening && (
                            <span className="text-micro rounded-full border border-hearth/70 bg-hearth/20 px-2.5 py-0.5 font-serif font-bold uppercase tracking-[0.14em] text-hearth">
                                {t('routines:bins.tonightBadge')}
                            </span>
                        )}
                        <h2 className={cn('font-serif font-semibold text-foreground', isKiosk ? 'text-h2' : 'text-h2')}>
                            {headline}
                        </h2>
                        <span className="text-caption capitalize text-muted-foreground">
                            · {t('routines:bins.collectionOn', { day: longDay(binNight.collectionDate) })}
                        </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                        {binNight.bins.map((bin) => (
                            <BinLidBadge
                                key={bin.id}
                                name={bin.name}
                                lidColor={bin.lidColor}
                                size={isKiosk ? 'sm' : 'md'}
                            />
                        ))}
                    </div>

                    {!isKiosk && followingBinNight && followingBinNight.bins.length > 0 && (
                        <p className="text-caption text-muted-foreground">
                            {t('routines:bins.following', {
                                day: longDay(followingBinNight.collectionDate),
                                names: followingBinNight.bins.map((b) => b.name).join(', '),
                            })}
                        </p>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5 sm:shrink-0">
                    {binNight.binsOut ? (
                        <div className="flex flex-wrap items-center gap-2.5 rounded-input border border-success/40 bg-success/10 px-3.5 py-2">
                            {binNight.completedBy && (
                                <MemberBadge
                                    name={binNight.completedBy.name}
                                    initial={binNight.completedBy.initial}
                                    color={binNight.completedBy.color}
                                    avatar={binNight.completedBy.avatar}
                                    size="sm"
                                />
                            )}
                            <div className="min-w-0">
                                <p className="text-caption flex items-center gap-1.5 font-semibold text-success">
                                    <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                                    {t('routines:bins.outDone')}
                                </p>
                                {(binNight.completedBy || doneTime) && (
                                    <p className="text-micro text-muted-foreground">
                                        {[binNight.completedBy?.name, doneTime].filter(Boolean).join(' · ')}
                                    </p>
                                )}
                            </div>
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => onToggleBinsOut(binNight.collectionDate, false)}
                                className="focus-circe-gold inline-flex min-h-11 items-center gap-1.5 rounded-input px-2.5 text-caption font-medium text-foreground underline-offset-2 hover:bg-surface-2/60 active:underline disabled:opacity-50"
                            >
                                <Undo2 className="h-4 w-4" aria-hidden="true" />
                                {t('kiosk:undo')}
                            </button>
                        </div>
                    ) : (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => onToggleBinsOut(binNight.collectionDate, true)}
                            className={`text-body ${cn(
                                'focus-circe-gold inline-flex min-h-12 items-center justify-center gap-2 rounded-pill px-5 font-semibold transition-transform active:scale-[0.98] disabled:opacity-50',
                                isImmediate
                                    ? 'btn-circe-gold font-serif'
                                    : 'border border-border-strong bg-surface-2/80 text-foreground hover:bg-surface-2',
                            )}`}
                        >
                            <Check className="h-5 w-5" aria-hidden="true" />
                            {t('routines:bins.markOut')}
                        </button>
                    )}

                    {!isKiosk && onManageBins && (
                        <button
                            type="button"
                            onClick={onManageBins}
                            aria-label={t('routines:bins.manage')}
                            className="focus-circe-gold inline-flex h-11 items-center gap-1.5 rounded-pill border border-border px-3.5 text-caption font-medium text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
                        >
                            <Settings2 className="h-4 w-4" aria-hidden="true" />
                            <span className="hidden sm:inline">{t('routines:bins.manageShort')}</span>
                        </button>
                    )}
                </div>
            </div>
        </section>
    );
};

export default BinNightBanner;
