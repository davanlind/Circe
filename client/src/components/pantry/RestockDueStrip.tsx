import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RestockOverview, RestockSuggestion } from '@openfamily/shared';
import { Emblem } from '../ui/Emblem';
import { useWebSocketUpdates } from '../../hooks/useWebSocketUpdates';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';

// Circe: the Kiosk's "Restock due" strip. A slim glass card that says, at a
// glance from across the kitchen, which regular products are due or overdue.
// It shows nothing at all when nothing is due. A content-tier glass card, so
// ?transparency=reduced on the Galaxy Tab A makes it solid like the panels.

const SHOWN = 6;
const REFRESH_MS = 10 * 60_000;

export const RestockDueStrip: React.FC<{ className?: string }> = ({ className }) => {
    const { t } = useTranslation('restock');
    const [due, setDue] = useState<RestockSuggestion[]>([]);

    const load = async () => {
        try {
            const res = await api.get<{ success: boolean; data: RestockOverview }>('/api/pantry/restock-suggestions');
            setDue(Array.isArray(res?.data?.suggestions) ? res.data.suggestions : []);
        } catch {
            // The kiosk stays quiet rather than show an error on the wall.
            setDue([]);
        }
    };

    useEffect(() => {
        void load();
        const id = setInterval(() => void load(), REFRESH_MS);
        return () => clearInterval(id);
    }, []);
    useWebSocketUpdates('pantry', () => void load());
    useWebSocketUpdates('shopping', () => void load());

    if (due.length === 0) return null;

    const when = (suggestion: RestockSuggestion): string =>
        suggestion.dueInDays < 0 ? t('kiosk.overdue') : suggestion.dueInDays === 0 ? t('kiosk.today') : t('kiosk.soon', { count: suggestion.dueInDays });

    return (
        <section
            aria-label={t('kiosk.title')}
            className={cn('glass-card flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3', className)}
        >
            <h2 className="flex shrink-0 items-center gap-2.5 font-serif text-h2">
                <Emblem name="amphora" className="icon-glow h-7 w-7" />
                {t('kiosk.title')}
            </h2>
            <ul className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                {due.slice(0, SHOWN).map((suggestion) => (
                    <li
                        key={suggestion.key}
                        className="flex items-baseline gap-2 rounded-full border border-border bg-surface-2/40 px-3.5 py-1.5"
                    >
                        <span className="text-body font-medium">{suggestion.name}</span>
                        <span className={cn('text-caption', suggestion.dueInDays < 0 ? 'text-danger' : suggestion.dueInDays === 0 ? 'text-warning' : 'text-hearth')}>
                            {when(suggestion)}
                        </span>
                    </li>
                ))}
                {due.length > SHOWN && (
                    <li className="text-caption text-muted-foreground">{t('kiosk.more', { count: due.length - SHOWN })}</li>
                )}
            </ul>
        </section>
    );
};

export default RestockDueStrip;
