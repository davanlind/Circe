import React from 'react';
import { useTranslation } from 'react-i18next';
import type { RoutineHistoryDay } from '../../lib/routines';
import { cn } from '../../lib/utils';

/**
 * Compact 7-day dot strip for a routine (oldest → today).
 * Twice-daily routines show AM / PM dual dots; weekly routines mark the exact
 * completed day solid and the rest of the completed ISO week softly covered.
 */
export const RoutineHistoryStrip: React.FC<{
    history: readonly RoutineHistoryDay[];
    compact?: boolean;
    className?: string;
}> = ({ history, compact = false, className }) => {
    const { t } = useTranslation('routines');
    const doneDays = history.filter((d) => d.status === 'done' || d.status === 'covered').length;

    return (
        <div
            className={cn('flex items-center justify-between gap-2', className)}
            aria-label={t('history.summary', { done: doneDays, total: history.length })}
        >
            <div className="flex items-center gap-1.5 sm:gap-2">
                {history.map((day) => {
                    const label = t(`weekdaysShort.${day.weekday}`);
                    return (
                        <div key={day.date} className="flex flex-col items-center gap-1">
                            {day.expectedCount === 2 ? (
                                <span
                                    className="inline-flex items-center gap-0.5"
                                    title={`${day.date}: ${day.doneCount}/2`}
                                >
                                    <span
                                        className="routine-dot h-2 w-2"
                                        data-status={day.amDone ? 'done' : day.isToday ? (day.status === 'overdue' ? 'overdue' : 'pending') : 'missed'}
                                    />
                                    <span
                                        className="routine-dot h-2 w-2"
                                        data-status={day.pmDone ? 'done' : day.isToday ? (day.status === 'overdue' ? 'overdue' : 'pending') : 'missed'}
                                    />
                                </span>
                            ) : (
                                <span
                                    className={cn('routine-dot', compact && 'h-2.5 w-2.5')}
                                    data-status={day.status}
                                    title={`${day.date}: ${t(`history.status.${day.status}`)}`}
                                />
                            )}
                            {!compact && (
                                <span
                                    className={
                                        day.isToday
                                            ? 'text-[10px] font-bold text-hearth'
                                            : 'text-[10px] font-medium text-muted-foreground'
                                    }
                                >
                                    {label}
                                </span>
                            )}
                        </div>
                    );
                })}
            </div>
            {!compact && (
                <span className="text-micro tabular-nums text-muted-foreground">
                    {doneDays}/{history.length}
                </span>
            )}
        </div>
    );
};

export default RoutineHistoryStrip;
