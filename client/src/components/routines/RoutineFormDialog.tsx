import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, Trash2 } from 'lucide-react';
import { Button, Dialog } from '../ui';
import { SwitchRow } from '../app/SettingsControls';
import {
    ROUTINE_ICONS_LIST,
    ROUTINE_ICON_MAP,
    type CreateRoutineRequest,
    type RoutineCategory,
    type RoutineIcon,
    type RoutineItem,
    type RoutineScheduleType,
} from '../../lib/routines';
import { cn } from '../../lib/utils';

const CATEGORIES: readonly RoutineCategory[] = ['pet', 'home', 'habit'];
const SCHEDULES: readonly RoutineScheduleType[] = ['daily', 'twice_daily', 'weekly'];
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

export interface RoutineFormDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    routine: RoutineItem | null;
    saving: boolean;
    onSave: (payload: CreateRoutineRequest, routineId?: string) => Promise<void>;
    onArchiveToggle?: (routine: RoutineItem) => Promise<void>;
    onDelete?: (routine: RoutineItem) => Promise<void>;
}

export const RoutineFormDialog: React.FC<RoutineFormDialogProps> = ({
    open,
    onOpenChange,
    routine,
    saving,
    onSave,
    onArchiveToggle,
    onDelete,
}) => {
    const { t } = useTranslation(['routines', 'common']);
    const [name, setName] = useState('');
    const [category, setCategory] = useState<RoutineCategory>('pet');
    const [icon, setIcon] = useState<RoutineIcon>('paw-print');
    const [scheduleType, setScheduleType] = useState<RoutineScheduleType>('daily');
    const [weeklyWeekday, setWeeklyWeekday] = useState<number>(6);
    const [dueByTime, setDueByTime] = useState('');
    const [dueByTimePm, setDueByTimePm] = useState('');
    const [pinToKiosk, setPinToKiosk] = useState(true);
    const [confirmDelete, setConfirmDelete] = useState(false);

    useEffect(() => {
        if (!open) return;
        setConfirmDelete(false);
        if (routine) {
            setName(routine.name);
            setCategory(routine.category);
            setIcon(routine.icon);
            setScheduleType(routine.scheduleType);
            setWeeklyWeekday(routine.weeklyWeekday ?? 6);
            setDueByTime(routine.dueByTime ?? '');
            setDueByTimePm(routine.dueByTimePm ?? '');
            setPinToKiosk(routine.pinToKiosk);
        } else {
            setName('');
            setCategory('pet');
            setIcon('paw-print');
            setScheduleType('daily');
            setWeeklyWeekday(6);
            setDueByTime('');
            setDueByTimePm('');
            setPinToKiosk(true);
        }
    }, [open, routine]);

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) return;
        const payload: CreateRoutineRequest = {
            name: trimmed,
            category,
            icon,
            scheduleType,
            weeklyWeekday: scheduleType === 'weekly' ? weeklyWeekday : null,
            dueByTime: /^\d{2}:\d{2}$/.test(dueByTime) ? dueByTime : null,
            dueByTimePm: scheduleType === 'twice_daily' && /^\d{2}:\d{2}$/.test(dueByTimePm) ? dueByTimePm : null,
            pinToKiosk,
        };
        await onSave(payload, routine?.id);
    };

    return (
        <Dialog
            open={open}
            onOpenChange={onOpenChange}
            title={routine ? t('routines:form.editTitle') : t('routines:form.newTitle')}
        >
            <form onSubmit={(e) => { void handleSubmit(e); }} className="space-y-5">
                <label className="block">
                    <span className="mb-1.5 block text-caption font-medium text-foreground">
                        {t('routines:form.name')}
                    </span>
                    <input
                        type="text"
                        required
                        maxLength={100}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={t('routines:form.namePlaceholder')}
                        className="input-nexus w-full text-[16px]"
                    />
                </label>

                <div>
                    <span className="mb-1.5 block text-caption font-medium text-foreground">
                        {t('routines:form.category')}
                    </span>
                    <div className="grid grid-cols-3 gap-2">
                        {CATEGORIES.map((cat) => (
                            <button
                                key={cat}
                                type="button"
                                aria-pressed={category === cat}
                                onClick={() => setCategory(cat)}
                                className={`text-caption ${cn(
                                    'focus-circe-gold min-h-11 rounded-input border px-3 font-medium transition-colors',
                                    category === cat
                                        ? 'border-primary bg-primary-soft text-primary'
                                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                )}`}
                            >
                                {t(`routines:categories.${cat}`)}
                            </button>
                        ))}
                    </div>
                </div>

                <div>
                    <span className="mb-1.5 block text-caption font-medium text-foreground">
                        {t('routines:form.icon')}
                    </span>
                    <div className="grid grid-cols-6 gap-2 sm:grid-cols-8">
                        {ROUTINE_ICONS_LIST.map((iconName) => {
                            const IconComp = ROUTINE_ICON_MAP[iconName];
                            const selected = icon === iconName;
                            return (
                                <button
                                    key={iconName}
                                    type="button"
                                    aria-label={iconName}
                                    aria-pressed={selected}
                                    onClick={() => setIcon(iconName)}
                                    className={cn(
                                        'focus-circe-gold flex h-11 w-full items-center justify-center rounded-input border transition-colors',
                                        selected
                                            ? 'border-primary bg-primary-soft text-primary'
                                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                    )}
                                >
                                    <IconComp className="h-5 w-5" aria-hidden="true" />
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div>
                    <span className="mb-1.5 block text-caption font-medium text-foreground">
                        {t('routines:form.schedule')}
                    </span>
                    <div className="grid grid-cols-3 gap-2">
                        {SCHEDULES.map((sched) => (
                            <button
                                key={sched}
                                type="button"
                                aria-pressed={scheduleType === sched}
                                onClick={() => setScheduleType(sched)}
                                className={`text-caption ${cn(
                                    'focus-circe-gold min-h-11 rounded-input border px-2 font-medium transition-colors',
                                    scheduleType === sched
                                        ? 'border-primary bg-primary-soft text-primary'
                                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                )}`}
                            >
                                {t(`routines:schedule.${sched === 'twice_daily' ? 'twiceDaily' : sched}`)}
                            </button>
                        ))}
                    </div>
                </div>

                {scheduleType === 'weekly' && (
                    <div>
                        <span className="mb-1.5 block text-caption font-medium text-foreground">
                            {t('routines:form.weeklyDay')}
                        </span>
                        <div className="grid grid-cols-7 gap-1.5">
                            {WEEKDAYS.map((day) => (
                                <button
                                    key={day}
                                    type="button"
                                    aria-pressed={weeklyWeekday === day}
                                    onClick={() => setWeeklyWeekday(day)}
                                    className={`text-caption ${cn(
                                        'focus-circe-gold flex min-h-11 items-center justify-center rounded-input border font-semibold transition-colors',
                                        weeklyWeekday === day
                                            ? 'border-primary bg-primary-soft text-primary'
                                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                    )}`}
                                >
                                    {t(`routines:weekdaysShort.${day}`)}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                <div className={cn('grid gap-3', scheduleType === 'twice_daily' ? 'grid-cols-2' : 'grid-cols-1')}>
                    <label className="block">
                        <span className="mb-1.5 block text-caption font-medium text-foreground">
                            {scheduleType === 'twice_daily'
                                ? t('routines:form.dueByAm')
                                : t('routines:form.dueBy')}
                        </span>
                        <div className="flex items-center gap-2">
                            <input
                                type="time"
                                value={dueByTime}
                                onChange={(e) => setDueByTime(e.target.value)}
                                className="input-nexus w-full text-[16px] tabular-nums"
                            />
                            {dueByTime && (
                                <button
                                    type="button"
                                    onClick={() => setDueByTime('')}
                                    className="min-h-11 shrink-0 rounded-input px-2 text-micro text-muted-foreground hover:text-foreground"
                                >
                                    {t('routines:form.clearTime')}
                                </button>
                            )}
                        </div>
                    </label>

                    {scheduleType === 'twice_daily' && (
                        <label className="block">
                            <span className="mb-1.5 block text-caption font-medium text-foreground">
                                {t('routines:form.dueByPm')}
                            </span>
                            <div className="flex items-center gap-2">
                                <input
                                    type="time"
                                    value={dueByTimePm}
                                    onChange={(e) => setDueByTimePm(e.target.value)}
                                    className="input-nexus w-full text-[16px] tabular-nums"
                                />
                                {dueByTimePm && (
                                    <button
                                        type="button"
                                        onClick={() => setDueByTimePm('')}
                                        className="min-h-11 shrink-0 rounded-input px-2 text-micro text-muted-foreground hover:text-foreground"
                                    >
                                        {t('routines:form.clearTime')}
                                    </button>
                                )}
                            </div>
                        </label>
                    )}
                </div>
                <p className="text-micro text-muted-foreground">{t('routines:form.dueByHint')}</p>

                <SwitchRow
                    label={t('routines:form.pinToKiosk')}
                    hint={t('routines:form.pinToKioskHint')}
                    checked={pinToKiosk}
                    onChange={setPinToKiosk}
                />

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                    {routine ? (
                        <div className="flex flex-wrap items-center gap-2">
                            {onArchiveToggle && (
                                <Button
                                    type="button"
                                    variant="secondary"
                                    disabled={saving}
                                    onClick={() => { void onArchiveToggle(routine); }}
                                >
                                    <Archive className="mr-1.5 h-4 w-4" aria-hidden="true" />
                                    {routine.archived ? t('routines:actions.restore') : t('routines:actions.archive')}
                                </Button>
                            )}
                            {onDelete && (
                                confirmDelete ? (
                                    <Button
                                        type="button"
                                        variant="destructive"
                                        disabled={saving}
                                        onClick={() => { void onDelete(routine); }}
                                    >
                                        <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                                        {t('routines:actions.confirmDelete')}
                                    </Button>
                                ) : (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        disabled={saving}
                                        onClick={() => setConfirmDelete(true)}
                                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                    >
                                        <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                                        {t('routines:actions.delete')}
                                    </Button>
                                )
                            )}
                        </div>
                    ) : (
                        <span />
                    )}

                    <div className="flex items-center gap-2">
                        <Button type="button" variant="secondary" disabled={saving} onClick={() => onOpenChange(false)}>
                            {t('common:actions.cancel')}
                        </Button>
                        <Button type="submit" disabled={saving || !name.trim()}>
                            {t('common:actions.save')}
                        </Button>
                    </div>
                </div>
            </form>
        </Dialog>
    );
};

export default RoutineFormDialog;
