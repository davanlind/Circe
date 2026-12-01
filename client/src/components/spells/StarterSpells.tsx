import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Plus } from 'lucide-react';
import { Button, useToast } from '../ui';
import { api } from '../../lib/api';
import { STARTER_SPELLS, type SpellRule, type StarterSpell } from '../../lib/spells';
import { SpellIcon } from './SpellIcon';

/**
 * The four ready-made spells, one tap each: the name, the blurb and the to-do
 * title are written in the reader's language when the spell is added, so the
 * Kiosk and the task list speak it too.
 */
export const StarterSpells: React.FC<{
    rules: SpellRule[];
    canEdit: boolean;
    onAdded: (rule: SpellRule) => void;
}> = ({ rules, canEdit, onAdded }) => {
    const { t } = useTranslation('spells');
    const { showToast } = useToast();
    const [adding, setAdding] = useState<string | null>(null);

    const add = async (starter: StarterSpell) => {
        setAdding(starter.id);
        try {
            const res = await api.post<{ success: boolean; data: SpellRule }>('/api/spells/rules', {
                name: t(`starters.${starter.id}.name`),
                triggerType: starter.triggerType,
                actionType: starter.actionType,
                config: { ...starter.config, taskTitle: t(`starters.${starter.id}.task`) },
            });
            if (res.success && res.data) onAdded(res.data);
            showToast({ title: t('rules.created') });
        } catch {
            showToast({ title: t('rules.saveError') });
        } finally {
            setAdding(null);
        }
    };

    return (
        <section aria-labelledby="starter-spells">
            <h2 id="starter-spells" className="font-serif text-h2 text-foreground">{t('starters.title')}</h2>
            <p className="mt-1 text-caption text-muted-foreground">{t('starters.hint')}</p>
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {STARTER_SPELLS.map((starter) => {
                    const has = rules.some((rule) => rule.triggerType === starter.triggerType);
                    return (
                        <div key={starter.id} className="glass-card flex flex-col gap-3 p-5">
                            <div className="flex items-center gap-3">
                                <span className="section-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.9rem]">
                                    <SpellIcon trigger={starter.triggerType} className="h-6 w-6" />
                                </span>
                                <h3 className="font-serif text-body font-semibold leading-snug text-foreground">{t(`starters.${starter.id}.name`)}</h3>
                            </div>
                            <p className="flex-1 text-caption text-muted-foreground">{t(`starters.${starter.id}.blurb`)}</p>
                            {canEdit && (
                                <Button
                                    variant={has ? 'secondary' : 'primary'}
                                    size="sm"
                                    disabled={adding !== null}
                                    onClick={() => void add(starter)}
                                >
                                    {has ? <Check className="mr-2 h-4 w-4" /> : <Plus className="mr-2 h-4 w-4" />}
                                    {has ? t('starters.again') : t('starters.add')}
                                </Button>
                            )}
                        </div>
                    );
                })}
            </div>
        </section>
    );
};

export default StarterSpells;
