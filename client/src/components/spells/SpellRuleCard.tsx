import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlaskConical, Trash2 } from 'lucide-react';
import { Badge, Button, Card, CardContent, Input, Select, useToast } from '../ui';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import { formatNumber, formatTime } from '../../i18n/format';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { formatTemperature } from '../../lib/units';
import {
    COOLDOWN_CHOICES,
    SLIDERS,
    SPELL_ACTIONS,
    formatWind,
    spellMessage,
    type SliderSpec,
    type SpellConfig,
    type SpellRule,
    type SpellRuleInput,
    type SpellTestResult,
} from '../../lib/spells';
import { RangeField, Segmented, Switch } from '../app/SettingsControls';
import { SpellIcon } from './SpellIcon';

/**
 * One household spell: what it watches (sliders in the household's units),
 * what it does when cast, how long it rests, what it sees in the forecast
 * right now, and "Test Rule Now" to see its banner on the Kiosk. Changes
 * save by themselves (sliders when they settle); children see it read-only.
 */

const relative = (iso: string, locale: string): string => {
    const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
    const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (Math.abs(minutes) < 60) return format.format(minutes, 'minute');
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 48) return format.format(hours, 'hour');
    return format.format(Math.round(hours / 24), 'day');
};

export const SpellRuleCard: React.FC<{
    rule: SpellRule;
    canEdit: boolean;
    onChanged: (rule: SpellRule) => void;
    onDeleted: (id: string) => void;
}> = ({ rule, canEdit, onChanged, onDeleted }) => {
    const { t, i18n } = useTranslation('spells');
    const units = useUnits();
    const { showToast } = useToast();
    const [config, setConfig] = useState<SpellConfig>(rule.config);
    const [taskTitle, setTaskTitle] = useState(rule.config.taskTitle ?? '');
    const [testing, setTesting] = useState(false);
    const pending = useRef<Partial<SpellRuleInput>>({});
    const timer = useRef(0);

    // Follow the server until something is being edited here.
    useEffect(() => {
        if (Object.keys(pending.current).length === 0) {
            setConfig(rule.config);
            setTaskTitle(rule.config.taskTitle ?? '');
        }
    }, [rule]);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    const send = async (update: SpellRuleInput) => {
        try {
            const res = await api.put<{ success: boolean; data: SpellRule }>(`/api/spells/rules/${rule.id}`, update);
            if (res.success && res.data) onChanged(res.data);
        } catch {
            showToast({ title: t('rules.saveError') });
        }
    };

    /** Settings sent together half a second after the last change. */
    const change = (update: SpellRuleInput, at = 600) => {
        if (update.config) setConfig((current) => ({ ...current, ...update.config }));
        pending.current = {
            ...pending.current,
            ...update,
            config: update.config || pending.current.config ? { ...pending.current.config, ...update.config } : undefined,
        };
        if (!pending.current.config) delete pending.current.config;
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
            const sending = pending.current;
            pending.current = {};
            void send(sending);
        }, at);
    };

    const test = async () => {
        setTesting(true);
        try {
            const res = await api.post<{ success: boolean; data: SpellTestResult }>(`/api/spells/rules/${rule.id}/test`, {});
            const result = res.data;
            showToast({
                title: result.matched ? t('test.sent') : t('test.sentNotNow'),
                description: result.taskTitle ? t('test.taskWould', { title: result.taskTitle }) : undefined,
            });
        } catch {
            showToast({ title: t('test.error') });
        } finally {
            setTesting(false);
        }
    };

    const remove = async () => {
        if (!window.confirm(t('rules.deleteConfirm', { name: rule.name }))) return;
        try {
            await api.delete(`/api/spells/rules/${rule.id}`);
            onDeleted(rule.id);
            showToast({ title: t('rules.deleted') });
        } catch {
            showToast({ title: t('rules.saveError') });
        }
    };

    const label = (spec: SliderSpec): string => {
        if (spec.field === 'thresholdC') return t(rule.triggerType === 'cold' ? 'fields.thresholdC_cold' : 'fields.thresholdC_heat');
        if (spec.field === 'withinDays' && rule.triggerType === 'pantry_expiring') return t('fields.pantryWithinDays');
        return t(`fields.${spec.field}`);
    };

    const display = (spec: SliderSpec, value: number): string => {
        switch (spec.kind) {
            case 'temperature': return formatTemperature(value, units, true);
            case 'speed': return formatWind(value, units);
            case 'percent': return `${formatNumber(value)}%`;
            case 'mm': return `${formatNumber(value)} mm`;
            default:
                if (rule.triggerType === 'pantry_expiring') return value === 0 ? t('expiringWithin.today') : t('expiringWithin.days', { count: value });
                return value === 0 ? t('lookAhead.today') : t('lookAhead.days', { count: value });
        }
    };

    const status = rule.status;
    const statusBadge = !rule.enabled
        ? <Badge variant="secondary">{t('status.off')}</Badge>
        : !status?.available
            ? <Badge variant="warning">{t(rule.triggerType === 'pantry_expiring' ? 'status.pantryUnavailable' : 'status.unavailable')}</Badge>
            : status.cooldownUntil
                ? <Badge variant="primary">{t('status.resting', { time: formatTime(status.cooldownUntil) })}</Badge>
                : status.matched
                    ? <Badge className="border-hearth/40 bg-hearth/10 text-hearth">{t('status.matched')}</Badge>
                    : <Badge>{t('status.watching')}</Badge>;

    const wantsTask = rule.actionType !== 'banner';
    const cooldownLabel = (hours: number) =>
        (hours === 0 ? t('cooldown.none') : hours % 24 === 0 ? t('cooldown.days', { count: hours / 24 }) : t('cooldown.hours', { count: hours }));
    const cooldowns = Array.from(new Set([...COOLDOWN_CHOICES, rule.cooldownHours])).sort((a, b) => a - b);

    return (
        <Card hover={false} className={cn(!rule.enabled && 'opacity-80')}>
            <CardContent className="space-y-5 pt-5 md:pt-6">
                {/* Name, state, switch */}
                <div className="flex items-start gap-3">
                    <span className="section-tile flex h-12 w-12 shrink-0 items-center justify-center rounded-[1rem]">
                        <SpellIcon trigger={rule.triggerType} className="h-7 w-7" />
                    </span>
                    <div className="min-w-0 flex-1">
                        <h3 className="truncate font-serif text-h2 font-semibold text-foreground">{rule.name}</h3>
                        <div className="mt-1 flex flex-wrap items-center gap-2">
                            <span className="text-micro uppercase tracking-[0.14em] text-muted-foreground">{t(`triggers.${rule.triggerType}`)}</span>
                            {statusBadge}
                        </div>
                    </div>
                    <Switch
                        checked={rule.enabled}
                        disabled={!canEdit}
                        label={t('rules.enabled')}
                        onChange={(enabled) => void send({ enabled })}
                    />
                </div>

                {/* What it sees right now */}
                {status && rule.enabled && (
                    <p className="rounded-input border border-border bg-surface-2/40 px-3 py-2.5 text-caption text-foreground">
                        {spellMessage(rule.triggerType, status.day, status.details, t, units)}
                    </p>
                )}

                {/* Thresholds */}
                <div className="space-y-4">
                    {SLIDERS[rule.triggerType].map((spec) => {
                        const value = Number(config[spec.field] ?? spec.min);
                        return (
                            <RangeField
                                key={spec.field}
                                id={`spell-${rule.id}-${spec.field}`}
                                label={label(spec)}
                                value={value}
                                min={spec.min}
                                max={spec.max}
                                step={spec.step}
                                display={display(spec, value)}
                                disabled={!canEdit}
                                onChange={(next) => {
                                    const update: SpellConfig = { [spec.field]: next };
                                    // Keep the beach's range the right way round.
                                    if (spec.field === 'minTempC' && next > Number(config.maxTempC)) update.maxTempC = next;
                                    if (spec.field === 'maxTempC' && next < Number(config.minTempC)) update.minTempC = next;
                                    change({ config: update });
                                }}
                            />
                        );
                    })}
                    {rule.triggerType === 'beach_day' && (
                        <div>
                            <p className="mb-1.5 text-caption font-medium text-foreground">{t('fields.days')}</p>
                            <Segmented
                                label={t('fields.days')}
                                value={config.days ?? 'any'}
                                disabled={!canEdit}
                                options={(['any', 'weekends', 'weekdays'] as const).map((value) => ({ value, label: t(`daysPref.${value}`) }))}
                                onChange={(days) => change({ config: { days } }, 0)}
                            />
                        </div>
                    )}
                </div>

                {/* What it does */}
                <div className="space-y-3 border-t border-border pt-4">
                    <div>
                        <p className="mb-1.5 text-caption font-medium text-foreground">{t('fields.action')}</p>
                        <Segmented
                            label={t('fields.action')}
                            value={rule.actionType}
                            disabled={!canEdit}
                            wrap
                            options={SPELL_ACTIONS.map((value) => ({ value, label: t(`actions.${value}`) }))}
                            onChange={(actionType) => void send({ actionType })}
                        />
                    </div>
                    {wantsTask && (
                        <Input
                            label={t('fields.taskTitle')}
                            value={taskTitle}
                            maxLength={120}
                            disabled={!canEdit}
                            placeholder={t(`defaultTask.${rule.triggerType}`)}
                            onChange={(event) => {
                                setTaskTitle(event.target.value);
                                change({ config: { taskTitle: event.target.value } }, 900);
                            }}
                        />
                    )}
                    <div>
                        <p className="mb-1.5 text-caption font-medium text-foreground">{t('fields.cooldown')}</p>
                        {canEdit ? (
                            <Select
                                value={String(rule.cooldownHours)}
                                onValueChange={(value) => void send({ cooldownHours: Number(value) })}
                                options={cooldowns.map((hours) => ({ value: String(hours), label: cooldownLabel(hours) }))}
                            />
                        ) : (
                            <p className="text-caption text-muted-foreground">{cooldownLabel(rule.cooldownHours)}</p>
                        )}
                        <p className="mt-1 text-micro text-muted-foreground">{t('cooldown.hint')}</p>
                    </div>
                </div>

                {/* Footer: history, attribution, test, delete */}
                <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
                    <p className="min-w-0 flex-1 text-micro text-muted-foreground">
                        {rule.lastTriggeredAt ? t('status.lastCast', { when: relative(rule.lastTriggeredAt, i18n.language) }) : t('status.neverCast')}
                        {rule.createdBy && (
                            <span
                                className="ml-2 inline-flex h-5 w-5 items-center justify-center rounded-full border border-hearth/40 align-middle font-serif text-[0.65rem] font-semibold text-hearth"
                                title={t('status.addedBy', { name: rule.createdBy.name })}
                                aria-label={t('status.addedBy', { name: rule.createdBy.name })}
                            >
                                {rule.createdBy.initial}
                            </span>
                        )}
                    </p>
                    {canEdit && (
                        <>
                            <Button variant="secondary" size="sm" onClick={() => void test()} disabled={testing}>
                                <FlaskConical className="mr-2 h-4 w-4" />
                                {t('test.button')}
                            </Button>
                            <Button variant="ghost" size="icon" onClick={() => void remove()} aria-label={t('rules.delete')}>
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </>
                    )}
                </div>
            </CardContent>
        </Card>
    );
};

export default SpellRuleCard;
