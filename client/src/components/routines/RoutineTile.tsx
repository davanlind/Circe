import React from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Check, Clock, Moon, Pencil, Sun, Undo2 } from 'lucide-react';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import {
    ROUTINE_ICON_MAP,
    formatHouseholdClock,
    type RoutineItem,
    type RoutineSlotKey,
} from '../../lib/routines';
import { cn } from '../../lib/utils';
import { MemberBadge } from '../notes/MemberBadge';
import { RoutineHistoryStrip } from './RoutineHistoryStrip';

export interface RoutineTileProps {
    routine: RoutineItem;
    /** True inside the Kiosk card (already glass), false on /routines (standalone glass card). */
    inset?: boolean;
    /** Hide 7-day strip on ultra-compact Kiosk cards if desired; defaults to false on /routines. */
    compactHistory?: boolean;
    manageMode?: boolean;
    isFirst?: boolean;
    isLast?: boolean;
    busyKey?: string | null;
    onCheckIn: (routine: RoutineItem, slotKey: RoutineSlotKey, localDate: string) => void;
    onUndo: (routine: RoutineItem, slotKey: RoutineSlotKey, localDate: string) => void;
    onEdit?: (routine: RoutineItem) => void;
    onMoveUp?: (routine: RoutineItem) => void;
    onMoveDown?: (routine: RoutineItem) => void;
}

/**
 * Large touch-friendly Celestial Liquid Glass check-in tile supporting daily,
 * twice_daily (AM/PM), and weekly routines with D/M member attribution,
 * amber due-by cutoff highlight, 7-day dot strip, and quick undo.
 */
export const RoutineTile: React.FC<RoutineTileProps> = ({
    routine,
    inset = false,
    compactHistory = false,
    manageMode = false,
    isFirst = false,
    isLast = false,
    busyKey = null,
    onCheckIn,
    onUndo,
    onEdit,
    onMoveUp,
    onMoveDown,
}) => {
    const { t } = useTranslation(['routines', 'kiosk']);
    const units = useUnits();
    const Icon = ROUTINE_ICON_MAP[routine.icon] ?? ROUTINE_ICON_MAP['check-circle'];

    const tileState = routine.hasOverdue
        ? 'overdue'
        : routine.allDone
            ? 'done'
            : 'pending';

    const scheduleSubtitle = (() => {
        if (routine.scheduleType === 'twice_daily') {
            return t('routines:schedule.twiceDaily');
        }
        if (routine.scheduleType === 'weekly') {
            return routine.weeklyWeekday
                ? t('routines:schedule.weeklyOn', { day: t(`routines:weekdays.${routine.weeklyWeekday}`) })
                : t('routines:schedule.weekly');
        }
        return t('routines:schedule.daily');
    })();

    const singleSlot = routine.scheduleType !== 'twice_daily' ? routine.slots[0] : null;
    const singleBusy = singleSlot ? busyKey === `${routine.id}:${singleSlot.slotKey}` : false;

    return (
        <article
            className={cn(
                'routine-tile p-4',
                !inset && 'glass-card p-5',
            )}
            data-inset={inset ? 'true' : undefined}
            data-state={tileState}
            aria-label={routine.name}
        >
            {/* Header row (single-slot unchecked routines make the header a single large tap target) */}
            {singleSlot && !singleSlot.completed ? (
                <div className="flex items-start gap-2">
                    <button
                        type="button"
                        disabled={singleBusy}
                        onClick={() => onCheckIn(routine, singleSlot.slotKey, singleSlot.localDate)}
                        className="focus-circe-gold flex min-h-12 flex-1 items-center gap-3.5 rounded-input text-left transition-transform active:scale-[0.985] disabled:opacity-60"
                    >
                        <span className="routine-niche">
                            <Icon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1">
                            <span className="block truncate font-serif text-body font-semibold text-foreground">
                                {routine.name}
                            </span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-micro text-muted-foreground">{scheduleSubtitle}</span>
                                {singleSlot.dueByTime && (
                                    <span
                                        className={
                                            singleSlot.overdue
                                                ? 'text-micro inline-flex items-center gap-1 font-semibold text-warning'
                                                : 'text-micro inline-flex items-center gap-1 text-muted-foreground'
                                        }
                                    >
                                        <Clock className="h-3 w-3" aria-hidden="true" />
                                        {singleSlot.overdue
                                            ? t('routines:status.pastDue', { time: formatHouseholdClock(singleSlot.dueByTime, units.clock) })
                                            : t('routines:status.dueBy', { time: formatHouseholdClock(singleSlot.dueByTime, units.clock) })}
                                    </span>
                                )}
                            </span>
                        </span>
                        <span
                            className={cn(
                                'flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 transition-colors',
                                singleSlot.overdue
                                    ? 'border-warning/80 bg-warning/10'
                                    : 'border-border-strong',
                            )}
                            aria-hidden="true"
                        />
                    </button>

                    {manageMode && (
                        <ManageControls
                            routine={routine}
                            isFirst={isFirst}
                            isLast={isLast}
                            onEdit={onEdit}
                            onMoveUp={onMoveUp}
                            onMoveDown={onMoveDown}
                        />
                    )}
                </div>
            ) : (
                <>
                    <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 items-center gap-3.5">
                            <span className="routine-niche">
                                <Icon className="h-5 w-5" aria-hidden="true" />
                            </span>
                            <div className="min-w-0 flex-1">
                                <h3 className="truncate font-serif text-body font-semibold text-foreground">
                                    {routine.name}
                                </h3>
                                <p className="mt-0.5 text-micro text-muted-foreground">{scheduleSubtitle}</p>
                            </div>
                        </div>

                        {manageMode && (
                            <ManageControls
                                routine={routine}
                                isFirst={isFirst}
                                isLast={isLast}
                                onEdit={onEdit}
                                onMoveUp={onMoveUp}
                                onMoveDown={onMoveDown}
                            />
                        )}
                    </div>

                    {/* Checked single slot */}
                    {singleSlot && singleSlot.completed && (
                        <div className="mt-3 flex items-center justify-between gap-2 rounded-input border border-success/40 bg-success/10 px-3 py-2">
                            <div className="flex min-w-0 items-center gap-2.5">
                                {singleSlot.completedBy ? (
                                    <MemberBadge
                                        name={singleSlot.completedBy.name}
                                        initial={singleSlot.completedBy.initial}
                                        color={singleSlot.completedBy.color}
                                        avatar={singleSlot.completedBy.avatar}
                                        size="sm"
                                    />
                                ) : (
                                    <Check className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                                )}
                                <div className="min-w-0">
                                    <p className="text-caption truncate font-semibold text-success">
                                        {t('routines:status.done')}
                                        {singleSlot.completedLocalTime
                                            ? ` · ${formatHouseholdClock(singleSlot.completedLocalTime, units.clock)}`
                                            : ''}
                                    </p>
                                    {singleSlot.completedBy && (
                                        <p className="text-micro truncate text-muted-foreground">
                                            {singleSlot.completedBy.name}
                                        </p>
                                    )}
                                </div>
                            </div>
                            <button
                                type="button"
                                disabled={singleBusy}
                                onClick={() => onUndo(routine, singleSlot.slotKey, singleSlot.localDate)}
                                aria-label={t('routines:actions.undoSlot', { name: routine.name })}
                                className="focus-circe-gold inline-flex min-h-11 shrink-0 items-center gap-1 rounded-input px-2.5 text-caption font-medium text-foreground underline-offset-2 hover:bg-surface-2/60 active:underline disabled:opacity-50"
                            >
                                <Undo2 className="h-4 w-4" aria-hidden="true" />
                                {t('kiosk:undo')}
                            </button>
                        </div>
                    )}

                    {/* Twice-daily AM / PM slots */}
                    {routine.scheduleType === 'twice_daily' && (
                        <div className="mt-3 grid grid-cols-2 gap-2">
                            {routine.slots.map((slot) => {
                                const slotBusy = busyKey === `${routine.id}:${slot.slotKey}`;
                                const SlotIcon = slot.slotKey === 'am' ? Sun : Moon;
                                const slotLabel = slot.slotKey === 'am' ? t('routines:slots.am') : t('routines:slots.pm');

                                if (slot.completed) {
                                    return (
                                        <div
                                            key={slot.slotKey}
                                            className="routine-slot justify-between"
                                            data-done="true"
                                        >
                                            <div className="flex min-w-0 items-center gap-2">
                                                {slot.completedBy ? (
                                                    <MemberBadge
                                                        name={slot.completedBy.name}
                                                        initial={slot.completedBy.initial}
                                                        color={slot.completedBy.color}
                                                        avatar={slot.completedBy.avatar}
                                                        size="sm"
                                                    />
                                                ) : (
                                                    <Check className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                                                )}
                                                <div className="min-w-0">
                                                    <p className="text-caption font-semibold text-success">
                                                        {slotLabel}
                                                    </p>
                                                    <p className="text-micro truncate text-muted-foreground">
                                                        {slot.completedLocalTime
                                                            ? formatHouseholdClock(slot.completedLocalTime, units.clock)
                                                            : slot.completedBy?.name}
                                                    </p>
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                disabled={slotBusy}
                                                onClick={() => onUndo(routine, slot.slotKey, slot.localDate)}
                                                aria-label={t('routines:actions.undoSlot', { name: `${routine.name} ${slotLabel}` })}
                                                className="focus-circe-gold flex h-11 w-11 shrink-0 items-center justify-center rounded-input text-muted-foreground hover:bg-surface-2/60 hover:text-foreground disabled:opacity-50"
                                            >
                                                <Undo2 className="h-4 w-4" aria-hidden="true" />
                                            </button>
                                        </div>
                                    );
                                }

                                return (
                                    <button
                                        key={slot.slotKey}
                                        type="button"
                                        disabled={slotBusy}
                                        onClick={() => onCheckIn(routine, slot.slotKey, slot.localDate)}
                                        className="routine-slot focus-circe-gold justify-between disabled:opacity-50"
                                        data-overdue={slot.overdue ? 'true' : undefined}
                                    >
                                        <span className="flex min-w-0 items-center gap-2">
                                            <SlotIcon
                                                className={cn(
                                                    'h-4 w-4 shrink-0',
                                                    slot.overdue ? 'text-warning' : 'text-hearth',
                                                )}
                                                aria-hidden="true"
                                            />
                                            <span className="min-w-0">
                                                <span className="block text-caption font-semibold text-foreground">
                                                    {slotLabel}
                                                </span>
                                                {slot.dueByTime && (
                                                    <span
                                                        className={
                                                            slot.overdue
                                                                ? 'text-micro block truncate font-semibold text-warning'
                                                                : 'text-micro block truncate text-muted-foreground'
                                                        }
                                                    >
                                                        {formatHouseholdClock(slot.dueByTime, units.clock)}
                                                    </span>
                                                )}
                                            </span>
                                        </span>
                                        <span
                                            className={cn(
                                                'h-5 w-5 shrink-0 rounded-full border-2',
                                                slot.overdue ? 'border-warning/80' : 'border-border-strong',
                                            )}
                                            aria-hidden="true"
                                        />
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </>
            )}

            {/* 7-day history dot strip */}
            {!compactHistory && (
                <div className="mt-3.5 border-t border-border/60 pt-2.5">
                    <RoutineHistoryStrip history={routine.history} />
                </div>
            )}
        </article>
    );
};

const ManageControls: React.FC<{
    routine: RoutineItem;
    isFirst: boolean;
    isLast: boolean;
    onEdit?: (routine: RoutineItem) => void;
    onMoveUp?: (routine: RoutineItem) => void;
    onMoveDown?: (routine: RoutineItem) => void;
}> = ({ routine, isFirst, isLast, onEdit, onMoveUp, onMoveDown }) => {
    const { t } = useTranslation('routines');
    return (
        <div className="flex shrink-0 items-center gap-1">
            {onMoveUp && (
                <button
                    type="button"
                    disabled={isFirst}
                    onClick={() => onMoveUp(routine)}
                    aria-label={t('actions.moveUp', { name: routine.name })}
                    className="focus-circe-gold flex h-11 w-11 items-center justify-center rounded-input text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-30"
                >
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
            )}
            {onMoveDown && (
                <button
                    type="button"
                    disabled={isLast}
                    onClick={() => onMoveDown(routine)}
                    aria-label={t('actions.moveDown', { name: routine.name })}
                    className="focus-circe-gold flex h-11 w-11 items-center justify-center rounded-input text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-30"
                >
                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </button>
            )}
            {onEdit && (
                <button
                    type="button"
                    onClick={() => onEdit(routine)}
                    aria-label={t('actions.edit', { name: routine.name })}
                    className="focus-circe-gold flex h-11 w-11 items-center justify-center rounded-input text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                </button>
            )}
        </div>
    );
};

export default RoutineTile;
