import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Plug, RefreshCw, Settings2, WifiOff } from 'lucide-react';
import { Button, useToast } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { api } from '../../lib/api';
import type { SmartHomeFeed } from '../../lib/smartHome';
import { formatTime } from '../../i18n/format';
import { cn } from '../../lib/utils';

// What the Smart Home page and the Kiosk card say when there is nothing to
// control yet, or no one at the other end. Plain content: the caller brings
// the glass.

export const useIsParent = (): boolean => {
    const { user } = useAuth();
    return Boolean(user?.is_owner) || (user?.role ?? '').toLowerCase() !== 'enfant';
};

/** Home Assistant is away: the last known states stay on show, and the reason is said. */
export const OfflineNotice: React.FC<{ feed: SmartHomeFeed; className?: string }> = ({ feed, className }) => {
    const { t } = useTranslation(['smartHome', 'common']);
    const { showToast } = useToast();
    const isParent = useIsParent();
    const [trying, setTrying] = useState(false);
    const connection = feed.status?.connection;
    // Circe's own server went quiet: what is shown may be old, and a tap would not arrive.
    const circeAway = feed.error;
    if (!circeAway && connection !== 'offline' && connection !== 'auth_failed' && connection !== 'connecting') return null;

    const retry = async () => {
        setTrying(true);
        try {
            if (!circeAway) await api.post('/api/smart-home/reconnect', {});
            await feed.reload();
        } catch {
            showToast({ title: t('smartHome:errors.other') });
        } finally {
            setTrying(false);
        }
    };
    const key = circeAway ? 'circeAway' : connection === 'auth_failed' ? 'authFailed' : connection === 'connecting' ? 'connecting' : 'offline';
    const retryAt = connection === 'offline' && !circeAway ? feed.status?.retryAt : null;
    return (
        <div role="status" className={cn('flex flex-wrap items-center gap-x-4 gap-y-2', className)}>
            <WifiOff className="h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
            <div className="min-w-0 flex-1 basis-56">
                <p className="text-body font-semibold text-foreground">{t(`smartHome:notices.${key}.title`)}</p>
                <p className="text-caption text-muted-foreground">
                    {t(`smartHome:notices.${key}.text`)}
                    {retryAt && ` ${t('smartHome:notices.retryAt', { time: formatTime(retryAt) })}`}
                </p>
            </div>
            {(circeAway || (isParent && connection !== 'connecting')) && (
                <Button type="button" variant="secondary" size="sm" disabled={trying} onClick={() => void retry()}>
                    <RefreshCw className={cn('mr-2 h-4 w-4', trying && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
                    {t('smartHome:notices.tryAgain')}
                </Button>
            )}
        </div>
    );
};

/** No Home Assistant yet, or no device chosen. */
export const EmptyHouse: React.FC<{ feed: SmartHomeFeed; reason: 'unconfigured' | 'nothingChosen' | 'nothingPinned'; compact?: boolean }> = ({ feed, reason, compact = false }) => {
    const { t } = useTranslation('smartHome');
    const { isModuleEnabled } = useAuth();
    const isParent = useIsParent();
    return (
        <div className={cn('text-center', compact ? 'py-2' : 'px-2 py-8')}>
            {!compact && <p className="font-serif text-h2 text-foreground">{t(`empty.${reason}.title`)}</p>}
            <p className={cn('mx-auto max-w-xl text-body text-muted-foreground', !compact && 'mt-2')}>
                {t(`empty.${reason}.text`)}{!isParent && ` ${t('empty.askParent')}`}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-3">
                {isParent && reason === 'unconfigured' && isModuleEnabled('integrations') && (
                    <Link to="/integrations">
                        <Button type="button" size={compact ? 'sm' : 'md'}><Plug className="mr-2 h-4 w-4" aria-hidden="true" />{t('empty.connect')}</Button>
                    </Link>
                )}
                {isParent && reason !== 'unconfigured' && (
                    <Link to="/settings#smart-home">
                        <Button type="button" size={compact ? 'sm' : 'md'}><Settings2 className="mr-2 h-4 w-4" aria-hidden="true" />{t('page.choose')}</Button>
                    </Link>
                )}
                {reason === 'unconfigured' && (
                    <Button type="button" variant="secondary" size={compact ? 'sm' : 'md'} onClick={feed.showPreview}>{t('demo.show')}</Button>
                )}
            </div>
        </div>
    );
};

/** The preview is never mistaken for the house. */
export const DemoLabel: React.FC<{ feed: SmartHomeFeed; short?: boolean }> = ({ feed, short = false }) => {
    const { t } = useTranslation('smartHome');
    if (!feed.demo) return null;
    return (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground">
            <span className="rounded-full border border-hearth/50 bg-hearth/10 px-2.5 py-0.5 font-semibold text-hearth">{t('demo.label')}</span>
            {!short && <span>{t('demo.text')}</span>}
            {!import.meta.env.VITE_DEMO && (
                <button type="button" onClick={feed.hidePreview} className="focus-circe-gold rounded-input px-2 py-1.5 font-semibold text-foreground underline underline-offset-4">
                    {t('demo.hide')}
                </button>
            )}
        </p>
    );
};
