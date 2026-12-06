import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import { Button, Dialog } from '../ui';
import {
    BIN_LID_STYLES,
    previewNextBinDate,
    type BinCadence,
    type BinLidColor,
    type BinSchedule,
    type CreateBinScheduleRequest,
} from '../../lib/routines';
import { longDay } from '../../lib/spells';
import { cn } from '../../lib/utils';

const LID_COLORS: readonly BinLidColor[] = ['red', 'yellow', 'green', 'purple'];
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

export interface BinScheduleDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    bin: BinSchedule | null;
    todayDate: string;
    saving: boolean;
    onSave: (payload: CreateBinScheduleRequest, binId?: string) => Promise<void>;
    onDelete?: (bin: BinSchedule) => Promise<void>;
}

export const BinScheduleDialog: React.FC<BinScheduleDialogProps> = ({
    open,
    onOpenChange,
    bin,
    todayDate,
    saving,
    onSave,
    onDelete,
}) => {
    const { t } = useTranslation(['routines', 'common']);
    const [name, setName] = useState('');
    const [lidColor, setLidColor] = useState<BinLidColor>('yellow');
    const [collectionWeekday, setCollectionWeekday] = useState<number>(2);
    const [cadence, setCadence] = useState<BinCadence>('fortnightly');
    const [anchorDate, setAnchorDate] = useState('');
    const [confirmDelete, setConfirmDelete] = useState(false);

    useEffect(() => {
        if (!open) return;
        setConfirmDelete(false);
        if (bin) {
            setName(bin.name);
            setLidColor(bin.lidColor);
            setCollectionWeekday(bin.collectionWeekday);
            setCadence(bin.cadence);
            setAnchorDate(bin.anchorDate ?? todayDate);
        } else {
            setName('');
            setLidColor('yellow');
            setCollectionWeekday(2);
            setCadence('fortnightly');
            setAnchorDate(todayDate);
        }
    }, [open, bin, todayDate]);

    const nextDate = previewNextBinDate(
        collectionWeekday,
        cadence,
        cadence === 'fortnightly' ? anchorDate : null,
        todayDate,
    );

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        const trimmed = name.trim();
        if (!trimmed) return;
        if (cadence === 'fortnightly' && !/^\d{4}-\d{2}-\d{2}$/.test(anchorDate)) return;
        await onSave(
            {
                name: trimmed,
                lidColor,
                collectionWeekday,
                cadence,
                anchorDate: cadence === 'fortnightly' ? anchorDate : null,
            },
            bin?.id,
        );
    };

    return (
        <Dialog
            open={open}
            onOpenChange={onOpenChange}
            title={bin ? t('routines:bins.form.editTitle') : t('routines:bins.form.newTitle')}
        >
            <form onSubmit={(e) => { void handleSubmit(e); }} className="space-y-5">
                <label className="block">
                    <span className="mb-1.5 block text-caption font-medium text-foreground">
                        {t('routines:bins.form.name')}
                    </span>
                    <input
                        type="text"
                        required
                        maxLength={80}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={t('routines:bins.form.namePlaceholder')}
                        className="input-nexus w-full text-[16px]"
                    />
                </label>

                <div>
                    <span className="mb-1.5 block text-caption font-medium text-foreground">
                        {t('routines:bins.form.lidColor')}
                    </span>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {LID_COLORS.map((color) => {
                            const style = BIN_LID_STYLES[color];
                            const selected = lidColor === color;
                            return (
                                <button
                                    key={color}
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => setLidColor(color)}
                                    className={`text-caption ${cn(
                                        'focus-circe-gold flex min-h-11 items-center gap-2 rounded-input border px-3 font-semibold transition-colors',
                                        selected
                                            ? 'border-primary bg-primary-soft text-primary'
                                            : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                    )}`}
                                >
                                    <span
                                        className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/30"
                                        style={{ backgroundColor: style.hex }}
                                        aria-hidden="true"
                                    />
                                    <span>{t(`routines:bins.colors.${color}`)}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div>
                    <span className="mb-1.5 block text-caption font-medium text-foreground">
                        {t('routines:bins.form.weekday')}
                    </span>
                    <div className="grid grid-cols-7 gap-1.5">
                        {WEEKDAYS.map((day) => (
                            <button
                                key={day}
                                type="button"
                                aria-pressed={collectionWeekday === day}
                                onClick={() => setCollectionWeekday(day)}
                                className={`text-caption ${cn(
                                    'focus-circe-gold flex min-h-11 items-center justify-center rounded-input border font-semibold transition-colors',
                                    collectionWeekday === day
                                        ? 'border-primary bg-primary-soft text-primary'
                                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                )}`}
                            >
                                {t(`routines:weekdaysShort.${day}`)}
                            </button>
                        ))}
                    </div>
                </div>

                <div>
                    <span className="mb-1.5 block text-caption font-medium text-foreground">
                        {t('routines:bins.form.cadence')}
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                        {(['weekly', 'fortnightly'] as const).map((c) => (
                            <button
                                key={c}
                                type="button"
                                aria-pressed={cadence === c}
                                onClick={() => setCadence(c)}
                                className={`text-caption ${cn(
                                    'focus-circe-gold min-h-11 rounded-input border px-3 font-medium transition-colors',
                                    cadence === c
                                        ? 'border-primary bg-primary-soft text-primary'
                                        : 'border-border bg-background text-muted-foreground hover:text-foreground',
                                )}`}
                            >
                                {t(`routines:bins.cadence.${c}`)}
                            </button>
                        ))}
                    </div>
                </div>

                {cadence === 'fortnightly' && (
                    <label className="block">
                        <span className="mb-1.5 block text-caption font-medium text-foreground">
                            {t('routines:bins.form.anchorDate')}
                        </span>
                        <input
                            type="date"
                            required
                            value={anchorDate}
                            onChange={(e) => setAnchorDate(e.target.value)}
                            className="input-nexus w-full text-[16px] tabular-nums"
                        />
                        <span className="mt-1 block text-micro text-muted-foreground">
                            {t('routines:bins.form.anchorHint')}
                        </span>
                    </label>
                )}

                {nextDate && (
                    <p className="text-caption rounded-input border border-border bg-surface-2/50 px-3 py-2 text-foreground">
                        {t('routines:bins.form.nextPreview', { day: longDay(nextDate) })}
                    </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                    {bin && onDelete ? (
                        confirmDelete ? (
                            <Button
                                type="button"
                                variant="destructive"
                                disabled={saving}
                                onClick={() => { void onDelete(bin); }}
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
                    ) : (
                        <span />
                    )}

                    <div className="flex items-center gap-2">
                        <Button type="button" variant="secondary" disabled={saving} onClick={() => onOpenChange(false)}>
                            {t('common:actions.cancel')}
                        </Button>
                        <Button
                            type="submit"
                            disabled={saving || !name.trim() || (cadence === 'fortnightly' && !anchorDate)}
                        >
                            {t('common:actions.save')}
                        </Button>
                    </div>
                </div>
            </form>
        </Dialog>
    );
};

export default BinScheduleDialog;
