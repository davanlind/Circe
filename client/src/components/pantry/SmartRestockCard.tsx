import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlarmClock, ShoppingCart, X } from 'lucide-react';
import type { RestockOverview, RestockSuggestion } from '@openfamily/shared';
import { Button, Card, CardContent, CardHeader, CardTitle, useToast } from '../ui';
import { Emblem } from '../ui/Emblem';
import { useWebSocketUpdates } from '../../hooks/useWebSocketUpdates';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';

// Circe: Smart Restock. What the family usually buys again about now, learnt
// from its own purchases (server/src/lib/restock, plain arithmetic, no AI):
// "Usually bought every 6 days, due in 1 day", with one tap to add it to the
// shopping list or to snooze it.

/** The learnt rhythm of a product, in words. */
export const useRestockWords = () => {
    const { t } = useTranslation('restock');
    const due = (suggestion: Pick<RestockSuggestion, 'dueInDays'>): string => {
        if (suggestion.dueInDays < 0) return t('due.overdue', { count: -suggestion.dueInDays });
        if (suggestion.dueInDays === 0) return t('due.today');
        return t('due.soon', { count: suggestion.dueInDays });
    };
    const cadence = (suggestion: Pick<RestockSuggestion, 'avgIntervalDays'>): string =>
        t('cadence', { count: Math.max(1, Math.round(suggestion.avgIntervalDays)) });
    return { due, cadence };
};

const isOverview = (value: unknown): value is RestockOverview =>
    Boolean(value) && typeof value === 'object' && Array.isArray((value as RestockOverview).suggestions);

export const SmartRestockCard: React.FC<{ className?: string }> = ({ className }) => {
    const { t } = useTranslation(['restock', 'common']);
    const { showToast } = useToast();
    const words = useRestockWords();
    const [overview, setOverview] = useState<RestockOverview | null>(null);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);

    const load = async () => {
        try {
            const res = await api.get<{ success: boolean; data: RestockOverview }>('/api/pantry/restock-suggestions');
            if (isOverview(res?.data)) {
                setOverview(res.data);
                setFailed(false);
            }
        } catch {
            setFailed(true);
        }
    };

    useEffect(() => { void load(); }, []);
    // A receipt, a ticked-off item or a snooze on another device changes it.
    useWebSocketUpdates('pantry', () => { void load(); });
    useWebSocketUpdates('shopping', () => { void load(); });

    const act = async (suggestion: RestockSuggestion, action: 'add-to-shopping' | 'snooze' | 'dismiss') => {
        setBusy(suggestion.key);
        // Gone from the card at once: the tap must feel like a tap.
        setOverview((prev) => (prev ? { ...prev, suggestions: prev.suggestions.filter((s) => s.key !== suggestion.key) } : prev));
        try {
            await api.post(`/api/pantry/restock-suggestions/${action}`, { key: suggestion.key });
            const done = action === 'add-to-shopping' ? 'added' : action === 'snooze' ? 'snoozed' : 'dismissed';
            showToast({ title: t(`restock:actions.${done}`, { name: suggestion.name }) });
        } catch {
            showToast({ title: t('restock:errors.action') });
        } finally {
            setBusy(null);
            void load();
        }
    };

    const suggestions = overview?.suggestions ?? [];

    return (
        <Card hover={false} className={className} aria-labelledby="smart-restock-title">
            <CardHeader className="flex flex-row items-center gap-3">
                <div className="section-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-input">
                    <Emblem name="sundial" className="icon-glow h-7 w-7" />
                </div>
                <div className="min-w-0 flex-1">
                    <CardTitle id="smart-restock-title" className="font-serif">{t('restock:title')}</CardTitle>
                    <p className="text-caption text-muted-foreground">{t('restock:subtitle')}</p>
                </div>
            </CardHeader>
            <CardContent>
                {failed && !overview && <p className="text-caption text-danger">{t('restock:errors.load')}</p>}

                {overview && suggestions.length > 0 && (
                    <ul className="space-y-2">
                        {suggestions.map((suggestion) => (
                            <li
                                key={suggestion.key}
                                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-input border border-border bg-surface-2/40 px-3 py-2.5"
                            >
                                <div className="min-w-0 flex-1 basis-48">
                                    <p className="break-words text-body font-medium text-foreground">{suggestion.name}</p>
                                    <p className="text-caption text-muted-foreground">
                                        {words.cadence(suggestion)}
                                        {' · '}
                                        <span className={cn('font-medium', suggestion.dueInDays < 0 ? 'text-danger' : suggestion.dueInDays === 0 ? 'text-warning' : 'text-hearth')}>
                                            {words.due(suggestion)}
                                        </span>
                                    </p>
                                </div>
                                {/* On a phone: name and dismiss on top, the two big buttons below. */}
                                <div className="order-3 flex w-full items-center gap-2 sm:order-2 sm:w-auto">
                                    <Button type="button" size="sm" className="min-w-0 flex-1 px-3 sm:flex-none sm:px-4" disabled={busy === suggestion.key} onClick={() => { void act(suggestion, 'add-to-shopping'); }}>
                                        <ShoppingCart className="mr-1.5 h-4 w-4 shrink-0" />
                                        <span className="truncate">{t('restock:actions.add')}</span>
                                    </Button>
                                    <Button type="button" size="sm" variant="secondary" className="min-w-0 flex-1 px-3 sm:flex-none sm:px-4" disabled={busy === suggestion.key} onClick={() => { void act(suggestion, 'snooze'); }}>
                                        <AlarmClock className="mr-1.5 h-4 w-4 shrink-0" />
                                        <span className="truncate">{t('restock:actions.snooze')}</span>
                                    </Button>
                                </div>
                                <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    className="order-2 shrink-0 sm:order-3"
                                    disabled={busy === suggestion.key}
                                    aria-label={t('restock:actions.dismiss')}
                                    title={t('restock:actions.dismiss')}
                                    onClick={() => { void act(suggestion, 'dismiss'); }}
                                >
                                    <X className="h-4 w-4" />
                                </Button>
                            </li>
                        ))}
                    </ul>
                )}

                {overview && suggestions.length === 0 && overview.learnedItems > 0 && (
                    <p className="text-body-sm text-muted-foreground">
                        {t('restock:empty.nothingDue', { days: overview.windowDays })}{' '}
                        {t('restock:empty.learned', { count: overview.learnedItems })}
                    </p>
                )}

                {overview && overview.learnedItems === 0 && (
                    <div className="space-y-1.5">
                        <p className="font-serif text-body font-semibold text-foreground">{t('restock:empty.title')}</p>
                        <p className="text-body-sm text-muted-foreground">{t('restock:empty.body')}</p>
                        {overview.trackedItems > 0 && (
                            <p className="text-caption text-hearth">{t('restock:empty.tracking', { count: overview.trackedItems })}</p>
                        )}
                    </div>
                )}
            </CardContent>
        </Card>
    );
};

export default SmartRestockCard;
