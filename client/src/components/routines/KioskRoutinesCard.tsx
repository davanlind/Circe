import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, Undo2 } from 'lucide-react';
import {
    checkInRoutine,
    toggleBinsOut,
    undoRoutineCheckIn,
    useRoutines,
    type RoutineItem,
    type RoutineSlotKey,
    type RoutinesFeed,
    type RoutinesOverview,
} from '../../lib/routines';
import { SECTION_EMBLEMS } from '../../design/sectionEmblems';
import { cn } from '../../lib/utils';
import { Emblem } from '../ui/Emblem';
import { BinNightBanner } from './BinNightBanner';
import { RoutineTile } from './RoutineTile';

const UNDO_MS = 5_000;

interface RecentCheckIn {
    key: string;
    routineId: string;
    slotKey: RoutineSlotKey;
    localDate: string;
    label: string;
}

export const useKioskRoutines = (enabled: boolean): RoutinesFeed => useRoutines({ enabled });

export const hasKioskRoutines = (data: RoutinesOverview | null): boolean =>
    Boolean(data && (data.binNight !== null || data.routines.some((r) => r.pinToKiosk)));

/**
 * Kiosk "Daily Routines & Bins" card: displays tonight's/tomorrow's Bin Night
 * status plus pinned routine check-in buttons with optimistic updates and a 5s undo bar.
 * Respects Night Quiet Hours by turning off glows while keeping controls tappable.
 */
export const KioskRoutinesCard: React.FC<{
    state: RoutinesFeed;
    quiet?: boolean;
    className?: string;
}> = ({ state, quiet = false, className }) => {
    const { t } = useTranslation(['routines', 'kiosk']);
    const { data, reload, setData } = state;
    const [busyKey, setBusyKey] = useState<string | null>(null);
    const [recentDone, setRecentDone] = useState<RecentCheckIn[]>([]);
    const timers = useRef(new Map<string, number>());

    useEffect(() => () => {
        for (const timer of timers.current.values()) {
            window.clearTimeout(timer);
        }
        timers.current.clear();
    }, []);

    if (!data || !hasKioskRoutines(data)) return null;

    const pinned = data.routines.filter((r) => !r.archived && r.pinToKiosk);

    const scheduleFade = (entry: RecentCheckIn) => {
        const existing = timers.current.get(entry.key);
        if (existing !== undefined) window.clearTimeout(existing);
        setRecentDone((prev) => [...prev.filter((item) => item.key !== entry.key), entry]);
        const timer = window.setTimeout(() => {
            timers.current.delete(entry.key);
            setRecentDone((prev) => prev.filter((item) => item.key !== entry.key));
        }, UNDO_MS);
        timers.current.set(entry.key, timer);
    };

    const clearRecent = (key: string) => {
        const existing = timers.current.get(key);
        if (existing !== undefined) {
            window.clearTimeout(existing);
            timers.current.delete(key);
        }
        setRecentDone((prev) => prev.filter((item) => item.key !== key));
    };

    const handleCheckIn = async (routine: RoutineItem, slotKey: RoutineSlotKey, localDate: string) => {
        const key = `${routine.id}:${slotKey}`;
        setBusyKey(key);
        // Optimistic mark
        setData((prev) => {
            if (!prev) return prev;
            return {
                ...prev,
                routines: prev.routines.map((r) => {
                    if (r.id !== routine.id) return r;
                    const slots = r.slots.map((s) =>
                        s.slotKey === slotKey ? { ...s, completed: true, overdue: false } : s,
                    );
                    return {
                        ...r,
                        slots,
                        allDone: slots.every((s) => s.completed),
                        hasOverdue: slots.some((s) => s.overdue),
                    };
                }),
            };
        });
        const label = routine.scheduleType === 'twice_daily'
            ? `${routine.name} (${slotKey.toUpperCase()})`
            : routine.name;
        scheduleFade({ key, routineId: routine.id, slotKey, localDate, label });
        try {
            const res = await checkInRoutine(routine.id, { slotKey, localDate });
            setData(res.overview);
        } catch {
            clearRecent(key);
            void reload();
        } finally {
            setBusyKey(null);
        }
    };

    const handleUndo = async (routine: RoutineItem, slotKey: RoutineSlotKey, localDate: string) => {
        const key = `${routine.id}:${slotKey}`;
        clearRecent(key);
        setBusyKey(key);
        setData((prev) => {
            if (!prev) return prev;
            return {
                ...prev,
                routines: prev.routines.map((r) => {
                    if (r.id !== routine.id) return r;
                    const slots = r.slots.map((s) =>
                        s.slotKey === slotKey
                            ? { ...s, completed: false, completedAt: null, completedLocalTime: null, completedBy: null }
                            : s,
                    );
                    return { ...r, slots, allDone: false };
                }),
            };
        });
        try {
            const res = await undoRoutineCheckIn(routine.id, { slotKey, localDate });
            setData(res.overview);
        } catch {
            void reload();
        } finally {
            setBusyKey(null);
        }
    };

    const handleBinsOut = async (collectionDate: string, binsOut: boolean) => {
        setBusyKey('bins');
        setData((prev) => {
            if (!prev || !prev.binNight) return prev;
            return {
                ...prev,
                binNight: { ...prev.binNight, binsOut },
            };
        });
        try {
            const res = await toggleBinsOut({ collectionDate, binsOut });
            setData(res.overview);
        } catch {
            void reload();
        } finally {
            setBusyKey(null);
        }
    };

    return (
        <section
            className={cn('kiosk-routines glass-card p-6 lg:p-8', className)}
            data-quiet={quiet ? 'true' : undefined}
            aria-label={t('routines:kiosk.title')}
        >
            <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
                <h2 className="flex items-center gap-3 font-serif text-h1">
                    <Emblem
                        name={SECTION_EMBLEMS['/routines']}
                        className={cn('h-8 w-8', !quiet && 'icon-glow')}
                    />
                    {t('routines:kiosk.title')}
                </h2>
                <Link
                    to="/routines"
                    className="focus-circe-gold ml-auto rounded-input px-2 py-2 text-caption font-semibold text-muted-foreground underline-offset-4 hover:underline"
                >
                    {t('routines:kiosk.all')}
                </Link>
            </div>

            {recentDone.map((entry) => (
                <div
                    key={entry.key}
                    role="status"
                    className="mb-3 flex items-center gap-3 rounded-input bg-success/10 px-3 py-2.5 text-success"
                >
                    <Check className="h-5 w-5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">
                        {t('routines:status.checkedOff', { name: entry.label })}
                    </span>
                    <button
                        type="button"
                        onClick={() => {
                            const target = pinned.find((r) => r.id === entry.routineId);
                            if (target) void handleUndo(target, entry.slotKey, entry.localDate);
                        }}
                        className="focus-circe-gold flex min-h-11 shrink-0 items-center gap-1.5 rounded-input px-2.5 text-caption font-medium underline-offset-2 active:underline"
                    >
                        <Undo2 className="h-4 w-4" aria-hidden="true" /> {t('kiosk:undo')}
                    </button>
                </div>
            ))}

            <div className="space-y-4">
                {data.binNight && (
                    <BinNightBanner
                        binNight={data.binNight}
                        variant="kiosk"
                        busy={busyKey === 'bins'}
                        onToggleBinsOut={(date, out) => { void handleBinsOut(date, out); }}
                    />
                )}

                {pinned.length > 0 && (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                        {pinned.map((routine) => (
                            <RoutineTile
                                key={routine.id}
                                routine={routine}
                                inset
                                compactHistory
                                busyKey={busyKey}
                                onCheckIn={(r, slot, date) => { void handleCheckIn(r, slot, date); }}
                                onUndo={(r, slot, date) => { void handleUndo(r, slot, date); }}
                            />
                        ))}
                    </div>
                )}
            </div>
        </section>
    );
};

export default KioskRoutinesCard;
