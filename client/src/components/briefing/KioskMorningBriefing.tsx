import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, EyeOff, Undo2 } from 'lucide-react';
import { dismissBriefing, useMorningBriefing } from '../../lib/briefing';
import { cn } from '../../lib/utils';
import { MorningBriefingView } from './MorningBriefingView';

// Circe Morning Briefing on the wall Kiosk: the day at a glance, until someone
// taps "Dismiss for today" (for the whole family, like a spell banner). The
// tap waits five seconds with an Undo, as the Kiosk's other taps do, before it
// is saved. Hidden in the night quiet hours, while the briefing is switched
// off in Settings, and while it cannot be read (the wall stays calm). A glass
// card like the Kiosk's others, solid with ?transparency=reduced.

const UNDO_MS = 5_000;

export const KioskMorningBriefing: React.FC<{ className?: string; quiet?: boolean }> = ({ className, quiet = false }) => {
    const { t } = useTranslation(['briefing', 'kiosk']);
    const { data, patch, reload } = useMorningBriefing();
    const [leaving, setLeaving] = useState(false);
    const timer = useRef(0);
    const pending = useRef(false);

    // Leaving the Kiosk within the five seconds still dismisses it.
    useEffect(() => () => {
        window.clearTimeout(timer.current);
        if (pending.current) void dismissBriefing().catch(() => undefined);
    }, []);

    const commit = () => {
        pending.current = false;
        setLeaving(false);
        patch((current) => ({ ...current, briefing: { ...current.briefing, dismissedToday: true } }));
        dismissBriefing().catch(() => { void reload(); });
    };

    const dismiss = () => {
        pending.current = true;
        setLeaving(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(commit, UNDO_MS);
    };

    const undo = () => {
        pending.current = false;
        window.clearTimeout(timer.current);
        setLeaving(false);
    };

    if (!data || quiet || !data.settings.enabled || data.briefing.dismissedToday) return null;

    if (leaving) {
        return (
            <div className={cn('glass-card flex items-center gap-3 px-5 py-3 text-success', className)} role="status">
                <Check className="h-5 w-5 shrink-0" aria-hidden="true" />
                <p className="min-w-0 flex-1 text-body">{t('briefing:dismissed')}</p>
                <button
                    type="button"
                    onClick={undo}
                    className="flex shrink-0 items-center gap-1.5 rounded-input px-2.5 py-1.5 text-caption font-medium underline-offset-2 active:underline focus-circe-gold"
                >
                    <Undo2 className="h-4 w-4" aria-hidden="true" /> {t('kiosk:undo')}
                </button>
            </div>
        );
    }

    return (
        <section className={cn('briefing-card glass-card p-6 lg:p-8', className)} data-enter="true" aria-label={t('briefing:title')}>
            <MorningBriefingView
                briefing={data.briefing}
                size="kiosk"
                actions={(
                    <button
                        type="button"
                        onClick={dismiss}
                        className="flex min-h-11 items-center gap-2 rounded-full px-3 text-caption font-medium text-muted-foreground transition-colors hover:text-foreground active:bg-surface-2 focus-circe-gold"
                    >
                        <EyeOff className="h-5 w-5" aria-hidden="true" />
                        <span className="hidden sm:inline">{t('briefing:dismiss')}</span>
                        <span className="sr-only sm:hidden">{t('briefing:dismiss')}</span>
                    </button>
                )}
            />
        </section>
    );
};

export default KioskMorningBriefing;
