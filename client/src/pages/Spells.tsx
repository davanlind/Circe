import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Loader2, MapPin } from 'lucide-react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { useToast } from '../components/ui';
import { Emblem } from '../components/ui/Emblem';
import { SECTION_EMBLEMS } from '../design/sectionEmblems';
import { api } from '../lib/api';
import { formatNumber } from '../i18n/format';
import { useAuth } from '../contexts/AuthContext';
import { useWebSocketUpdates } from '../hooks/useWebSocketUpdates';
import { STARTER_SPELLS, type SpellRule } from '../lib/spells';
import type { SpellForecast } from '@openfamily/shared';
import { StarterSpells } from '../components/spells/StarterSpells';
import { SpellRuleCard } from '../components/spells/SpellRuleCard';
import { BeachDayPanel } from '../components/spells/BeachDayPanel';

/**
 * Circe Spells & Beach Day, in two sections. Beaches comes first: the Favourite
 * Beaches with their live conditions and the AI Suggested Beaches. Rules is the
 * household's spellbook of small automations (rain on the washing, a hot day, a
 * cold snap, wind, food to use up, the next good beach day).
 * Parents cast and tune the spells; everyone sees them and the beaches.
 */

type Tab = 'beaches' | 'rules';

const Spells: React.FC = () => {
    const { t } = useTranslation(['spells', 'nav']);
    const { user } = useAuth();
    const { showToast } = useToast();
    const isParent = Boolean(user?.is_owner) || (user?.role ?? '').toLowerCase() !== 'enfant';
    const [params, setParams] = useSearchParams();
    const tab: Tab = params.get('tab') === 'rules' ? 'rules' : 'beaches';
    const [rules, setRules] = useState<SpellRule[]>([]);
    const [loading, setLoading] = useState(true);
    const [forecast, setForecast] = useState<SpellForecast | null>(null);
    const [focusRule, setFocusRule] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const res = await api.get<{ success: boolean; data: SpellRule[] }>('/api/spells/rules');
            if (res.success && Array.isArray(res.data)) setRules(res.data);
        } catch {
            // Leave what is shown; the next update retries.
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
        api.get<{ success: boolean; data: SpellForecast }>('/api/spells/forecast')
            .then((res) => setForecast(res.data))
            .catch(() => setForecast(null));
    }, [load]);
    useWebSocketUpdates('spells', () => void load());

    // "Tune the criteria" under Beaches opens the beach spell here.
    useEffect(() => {
        if (tab !== 'rules' || !focusRule) return;
        const id = window.setTimeout(() => {
            document.getElementById(`spell-${focusRule}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            setFocusRule(null);
        }, 80);
        return () => window.clearTimeout(id);
    }, [tab, focusRule]);

    const setTab = (next: Tab) => setParams(next === 'rules' ? { tab: 'rules' } : {}, { replace: true });

    const replace = (rule: SpellRule) => setRules((list) => {
        const found = list.some((r) => r.id === rule.id);
        return found ? list.map((r) => (r.id === rule.id ? rule : r)) : [...list, rule];
    });

    const castBeachSpell = async () => {
        const starter = STARTER_SPELLS[0];
        try {
            const res = await api.post<{ success: boolean; data: SpellRule }>('/api/spells/rules', {
                name: t('starters.beach.name'),
                triggerType: starter.triggerType,
                actionType: starter.actionType,
                config: { ...starter.config, taskTitle: t('starters.beach.task') },
            });
            if (res.success && res.data) replace(res.data);
            showToast({ title: t('rules.created') });
        } catch {
            showToast({ title: t('rules.saveError') });
        }
    };

    const tuneCriteria = () => {
        const beachRule = rules.find((rule) => rule.triggerType === 'beach_day');
        if (beachRule) setFocusRule(beachRule.id);
        setTab('rules');
    };

    const tabClass = 'inline-flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-pill px-6 py-2 font-serif text-body font-semibold text-muted-foreground transition-colors duration-fast ease-soft data-[state=active]:bg-card data-[state=active]:text-primary data-[state=active]:shadow-surface';

    return (
        <div className="mx-auto max-w-4xl space-y-6 xl:max-w-6xl">
            <div className="flex items-center gap-4">
                <span className="section-tile flex h-16 w-16 shrink-0 items-center justify-center rounded-[1.25rem]">
                    <Emblem name={SECTION_EMBLEMS['/spells']} className="icon-glow h-10 w-10" />
                </span>
                <div className="min-w-0 flex-1">
                    <h1 className="font-serif text-h1 text-foreground">{t('title')}</h1>
                    <p className="text-body text-muted-foreground">{t('subtitle')}</p>
                    {forecast && (
                        <p className="mt-1 flex items-center gap-1.5 text-micro text-muted-foreground" title={t('forecastHint')}>
                            <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                            {forecast.status === 'ok'
                                ? t('forecastFor', { lat: formatNumber(forecast.latitude, { maximumFractionDigits: 2 }), lon: formatNumber(forecast.longitude, { maximumFractionDigits: 2 }) })
                                : t('message.unavailable')}
                        </p>
                    )}
                </div>
            </div>

            <TabsPrimitive.Root value={tab} onValueChange={(value) => setTab(value as Tab)}>
                <TabsPrimitive.List className="inline-flex min-h-[44px] w-full gap-1 rounded-[1.375rem] bg-surface-2 p-1 sm:w-auto">
                    <TabsPrimitive.Trigger value="beaches" className={tabClass}>
                        <Emblem name="sunOverWaves" className="h-5 w-5" />{t('tabs.beaches')}
                    </TabsPrimitive.Trigger>
                    <TabsPrimitive.Trigger value="rules" className={tabClass}>
                        <Emblem name="spellbook" className="h-5 w-5" />{t('tabs.rules')}
                    </TabsPrimitive.Trigger>
                </TabsPrimitive.List>

                <TabsPrimitive.Content value="rules" className="mt-6 space-y-8 focus:outline-none">
                    {!isParent && (
                        <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
                            <AlertCircle className="h-4 w-4 shrink-0" />{t('parentOnly')}
                        </p>
                    )}
                    <StarterSpells rules={rules} canEdit={isParent} onAdded={replace} />

                    <section aria-labelledby="household-spells">
                        <h2 id="household-spells" className="font-serif text-h2 text-foreground">{t('rules.title')}</h2>
                        {loading ? (
                            <div className="flex justify-center py-10 text-muted-foreground">
                                <Loader2 className="h-6 w-6 animate-spin" aria-label={t('loading')} />
                            </div>
                        ) : rules.length === 0 ? (
                            <p className="mt-3 text-body text-muted-foreground">{t('rules.empty')}</p>
                        ) : (
                            <div className="mt-4 grid grid-cols-1 items-start gap-5 lg:grid-cols-2">
                                {rules.map((rule) => (
                                    <div key={rule.id} id={`spell-${rule.id}`} className="scroll-mt-24">
                                        <SpellRuleCard
                                            rule={rule}
                                            canEdit={isParent}
                                            onChanged={replace}
                                            onDeleted={(id) => setRules((list) => list.filter((r) => r.id !== id))}
                                        />
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                </TabsPrimitive.Content>

                <TabsPrimitive.Content value="beaches" className="mt-6 focus:outline-none">
                    <BeachDayPanel canEditRules={isParent} onCastBeachSpell={() => void castBeachSpell()} onTuneCriteria={tuneCriteria} />
                </TabsPrimitive.Content>
            </TabsPrimitive.Root>
        </div>
    );
};

export default Spells;
