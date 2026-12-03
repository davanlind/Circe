import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { EyeOff, Loader2, RefreshCw, Settings2 } from 'lucide-react';
import { Button } from '../components/ui';
import { MorningBriefingView } from '../components/briefing/MorningBriefingView';
import { undismissBriefing, useMorningBriefing } from '../lib/briefing';
import { cn } from '../lib/utils';

/**
 * Circe Morning Briefing as a page: where the daily push opens, and where a
 * phone reads the day at a glance. It shows today's briefing even while it is
 * switched off or dismissed on the Kiosk, and says so.
 */

const Briefing: React.FC = () => {
    const { t } = useTranslation('briefing');
    const { data, status, reload, patch } = useMorningBriefing();
    const [refreshing, setRefreshing] = useState(false);
    const [restoring, setRestoring] = useState(false);

    const refresh = async () => {
        setRefreshing(true);
        try {
            await reload();
        } finally {
            setRefreshing(false);
        }
    };

    const showOnKiosk = async () => {
        setRestoring(true);
        try {
            await undismissBriefing();
            patch((current) => ({ ...current, briefing: { ...current.briefing, dismissedToday: false } }));
        } catch {
            void reload();
        } finally {
            setRestoring(false);
        }
    };

    const actions = (
        <>
            <button
                type="button"
                onClick={() => { void refresh(); }}
                disabled={refreshing}
                aria-label={t('page.refresh')}
                title={t('page.refresh')}
                className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground active:bg-surface-2 focus-circe-gold disabled:opacity-60"
            >
                <RefreshCw className={cn('h-5 w-5', refreshing && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
            </button>
            <Link
                to="/settings#morning-briefing"
                aria-label={t('page.settings')}
                title={t('page.settings')}
                className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground active:bg-surface-2 focus-circe-gold"
            >
                <Settings2 className="h-5 w-5" aria-hidden="true" />
            </Link>
        </>
    );

    return (
        <div className="mx-auto max-w-3xl space-y-4 xl:max-w-4xl">
            {status === 'loading' && !data && (
                <div className="flex justify-center py-16 text-muted-foreground" role="status" aria-label={t('page.loading')}>
                    <Loader2 className="h-8 w-8 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                </div>
            )}

            {status === 'error' && !data && (
                <section className="glass-card flex flex-col items-start gap-3 p-6" role="alert">
                    <h1 className="font-serif text-h2 text-foreground">{t('title')}</h1>
                    <p className="text-body text-muted-foreground">{t('page.error')}</p>
                    <Button type="button" variant="secondary" onClick={() => { void refresh(); }} disabled={refreshing}>
                        <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />{t('page.retry')}
                    </Button>
                </section>
            )}

            {data && (
                <>
                    {!data.settings.enabled && (
                        <p className="glass-card px-5 py-3 text-caption text-muted-foreground">
                            {t('page.switchedOff')}{' '}
                            <Link to="/settings#morning-briefing" className="font-medium text-hearth underline-offset-2 hover:underline">{t('page.openSettings')}</Link>
                        </p>
                    )}
                    {data.settings.enabled && data.briefing.dismissedToday && (
                        <div className="glass-card flex flex-wrap items-center gap-3 px-5 py-3">
                            <EyeOff className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                            <p className="min-w-0 flex-1 text-caption text-muted-foreground">{t('page.dismissedOnKiosk')}</p>
                            <Button type="button" variant="ghost" size="sm" onClick={() => { void showOnKiosk(); }} disabled={restoring}>
                                {t('page.showOnKiosk')}
                            </Button>
                        </div>
                    )}
                    <section className="briefing-card glass-card p-5 md:p-7" data-enter="true" aria-label={t('title')}>
                        <MorningBriefingView briefing={data.briefing} size="regular" actions={actions} titleAs="h1" />
                    </section>
                </>
            )}
        </div>
    );
};

export default Briefing;
