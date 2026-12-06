import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, PawPrint, Plus } from 'lucide-react';
import { Button } from '../ui';
import { SwitchRow } from '../app/SettingsControls';
import type { ApplyRoutinePresetsRequest, RoutinePresetKey } from '../../lib/routines';
import { cn } from '../../lib/utils';

const PRESET_ORDER: readonly RoutinePresetKey[] = [
    'pet_morning_feed',
    'pet_evening_feed',
    'pet_feed_twice_daily',
    'litter_tray',
    'water_bowl',
    'lock_doors',
    'dishwasher',
    'council_bins',
];

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

export interface StarterPresetsPanelProps {
    saving: boolean;
    isParent: boolean;
    inset?: boolean;
    onApply: (payload: ApplyRoutinePresetsRequest) => Promise<void>;
}

/**
 * First-run & dialog starter presets panel: Pet Morning/Evening Feed,
 * Litter Tray, Water Bowl, Lock Up Doors, Dishwasher, and Australian Council Bins.
 */
export const StarterPresetsPanel: React.FC<StarterPresetsPanelProps> = ({
    saving,
    isParent,
    inset = false,
    onApply,
}) => {
    const { t } = useTranslation('routines');
    const [selected, setSelected] = useState<Set<RoutinePresetKey>>(
        () => new Set(['pet_morning_feed', 'pet_evening_feed', 'litter_tray', 'council_bins']),
    );
    const [binWeekday, setBinWeekday] = useState<number>(2);
    const [recyclingThisWeek, setRecyclingThisWeek] = useState(true);

    const toggle = (key: RoutinePresetKey) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    const binsSelected = selected.has('council_bins');

    const submit = async () => {
        if (selected.size === 0 || !isParent) return;
        await onApply({
            presetKeys: Array.from(selected),
            ...(binsSelected ? { binCollectionWeekday: binWeekday, recyclingThisWeek } : {}),
        });
    };

    return (
        <div className={cn(!inset && 'glass-card p-6', 'space-y-5')}>
            <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-primary-soft text-hearth">
                    <PawPrint className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                    <h2 className="font-serif text-h2 text-foreground">{t('presets.title')}</h2>
                    <p className="mt-1 text-caption text-muted-foreground">{t('presets.subtitle')}</p>
                </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {PRESET_ORDER.map((key) => {
                    const active = selected.has(key);
                    return (
                        <button
                            key={key}
                            type="button"
                            disabled={!isParent}
                            aria-pressed={active}
                            onClick={() => toggle(key)}
                            className={cn(
                                'focus-circe-gold flex min-h-14 items-start gap-3 rounded-card border p-3.5 text-left transition-colors disabled:opacity-60',
                                active
                                    ? 'border-primary/70 bg-primary-soft/60'
                                    : 'border-border bg-surface-2/40 hover:bg-surface-2/70',
                            )}
                        >
                            <span
                                className={cn(
                                    'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border',
                                    active
                                        ? 'border-primary bg-primary text-primary-foreground'
                                        : 'border-border-strong bg-background',
                                )}
                                aria-hidden="true"
                            >
                                {active && <Check className="h-3.5 w-3.5" />}
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="block text-body font-semibold text-foreground">
                                    {t(`presets.items.${key}.name`)}
                                </span>
                                <span className="mt-0.5 block text-micro text-muted-foreground">
                                    {t(`presets.items.${key}.hint`)}
                                </span>
                            </span>
                        </button>
                    );
                })}
            </div>

            {binsSelected && (
                <div className="space-y-4 rounded-card border border-border bg-surface-2/40 p-4">
                    <div>
                        <span className="mb-2 block text-caption font-medium text-foreground">
                            {t('presets.binWeekday')}
                        </span>
                        <div className="grid grid-cols-7 gap-1.5">
                            {WEEKDAYS.map((day) => (
                                <button
                                    key={day}
                                    type="button"
                                    disabled={!isParent}
                                    aria-pressed={binWeekday === day}
                                    onClick={() => setBinWeekday(day)}
                                    className={`text-caption ${cn(
                                        'focus-circe-gold flex min-h-11 items-center justify-center rounded-input border font-semibold transition-colors',
                                        binWeekday === day
                                            ? 'border-primary bg-primary-soft text-primary'
                                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                    )}`}
                                >
                                    {t(`weekdaysShort.${day}`)}
                                </button>
                            ))}
                        </div>
                    </div>
                    <SwitchRow
                        label={t('presets.recyclingThisWeek')}
                        hint={t('presets.recyclingThisWeekHint')}
                        checked={recyclingThisWeek}
                        disabled={!isParent}
                        onChange={setRecyclingThisWeek}
                    />
                </div>
            )}

            <div className="flex items-center justify-between gap-3">
                {!isParent ? (
                    <p className="text-micro text-muted-foreground">{t('parentOnly')}</p>
                ) : (
                    <span className="text-caption text-muted-foreground">
                        {t('presets.selectedCount', { count: selected.size })}
                    </span>
                )}
                <Button
                    type="button"
                    disabled={!isParent || saving || selected.size === 0}
                    onClick={() => { void submit(); }}
                >
                    <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                    {t('presets.apply')}
                </Button>
            </div>
        </div>
    );
};

export default StarterPresetsPanel;
