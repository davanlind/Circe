import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    Archive,
    ArrowDown,
    ArrowUp,
    ArrowUpDown,
    Loader2,
    Pencil,
    Plus,
    RefreshCw,
    RotateCcw,
    SlidersHorizontal,
    Trash2,
} from 'lucide-react';
import { Button, Dialog, useToast } from '../components/ui';
import { Emblem } from '../components/ui/Emblem';
import { BinLidBadge } from '../components/routines/BinLidBadge';
import { BinNightBanner } from '../components/routines/BinNightBanner';
import { BinScheduleDialog } from '../components/routines/BinScheduleDialog';
import { RoutineFormDialog } from '../components/routines/RoutineFormDialog';
import { RoutineTile } from '../components/routines/RoutineTile';
import { StarterPresetsPanel } from '../components/routines/StarterPresetsPanel';
import { useAuth } from '../contexts/AuthContext';
import { SECTION_EMBLEMS } from '../design/sectionEmblems';
import {
    applyRoutinePresets,
    checkInRoutine,
    createBinSchedule,
    createRoutine,
    deleteBinSchedule,
    deleteRoutine,
    reorderBinSchedules,
    reorderRoutines,
    toggleBinsOut,
    undoRoutineCheckIn,
    updateBinSchedule,
    updateRoutine,
    useRoutines,
    type ApplyRoutinePresetsRequest,
    type BinSchedule,
    type CreateBinScheduleRequest,
    type CreateRoutineRequest,
    type RoutineCategory,
    type RoutineItem,
    type RoutineSlotKey,
} from '../lib/routines';
import { longDay } from '../lib/spells';
import { cn } from '../lib/utils';

type CategoryFilter = 'all' | RoutineCategory;
const FILTERS: readonly CategoryFilter[] = ['all', 'pet', 'home', 'habit'];

const Routines: React.FC = () => {
    const { t } = useTranslation(['routines', 'kiosk', 'common']);
    const { user } = useAuth();
    const { showToast } = useToast();
    const isParent = Boolean(user?.is_owner || user?.role !== 'enfant');

    const [showArchived, setShowArchived] = useState(false);
    const { data, status, reload, setData } = useRoutines({ includeArchived: showArchived });

    const [filter, setFilter] = useState<CategoryFilter>('all');
    const [manageMode, setManageMode] = useState(false);
    const [manageBinsOpen, setManageBinsOpen] = useState(false);
    const [presetsOpen, setPresetsOpen] = useState(false);

    const [routineDialogOpen, setRoutineDialogOpen] = useState(false);
    const [editingRoutine, setEditingRoutine] = useState<RoutineItem | null>(null);
    const [binDialogOpen, setBinDialogOpen] = useState(false);
    const [editingBin, setEditingBin] = useState<BinSchedule | null>(null);

    const [saving, setSaving] = useState(false);
    const [busyKey, setBusyKey] = useState<string | null>(null);

    const routines = useMemo(() => data?.routines ?? [], [data?.routines]);
    const archivedRoutines = useMemo(() => data?.archivedRoutines ?? [], [data?.archivedRoutines]);
    const bins = useMemo(() => data?.bins ?? [], [data?.bins]);

    const filteredRoutines = useMemo(
        () => (filter === 'all' ? routines : routines.filter((r) => r.category === filter)),
        [routines, filter],
    );

    const pendingCounts = useMemo(() => {
        const counts: Record<CategoryFilter, number> = { all: 0, pet: 0, home: 0, habit: 0 };
        for (const r of routines) {
            if (!r.allDone) {
                counts.all += 1;
                counts[r.category] += 1;
            }
        }
        return counts;
    }, [routines]);

    const handleCheckIn = async (routine: RoutineItem, slotKey: RoutineSlotKey, localDate: string) => {
        const key = `${routine.id}:${slotKey}`;
        setBusyKey(key);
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
        try {
            const res = await checkInRoutine(routine.id, { slotKey, localDate });
            setData(res.overview);
            if (!res.alreadyCompleted) {
                showToast({
                    title: t('status.checkedOff', { name: routine.name }),
                    actionLabel: t('kiosk:undo'),
                    onAction: () => { void handleUndo(routine, slotKey, localDate); },
                });
            }
        } catch {
            void reload();
            showToast({ title: t('errors.actionFailed') });
        } finally {
            setBusyKey(null);
        }
    };

    const handleUndo = async (routine: RoutineItem, slotKey: RoutineSlotKey, localDate: string) => {
        const key = `${routine.id}:${slotKey}`;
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
            showToast({ title: t('errors.actionFailed') });
        } finally {
            setBusyKey(null);
        }
    };

    const handleToggleBinsOut = async (collectionDate: string, binsOut: boolean) => {
        setBusyKey('bins');
        setData((prev) => {
            if (!prev || !prev.binNight) return prev;
            return { ...prev, binNight: { ...prev.binNight, binsOut } };
        });
        try {
            const res = await toggleBinsOut({ collectionDate, binsOut });
            setData(res.overview);
            if (binsOut && res.changed) {
                showToast({
                    title: t('bins.outDone'),
                    actionLabel: t('kiosk:undo'),
                    onAction: () => { void handleToggleBinsOut(collectionDate, false); },
                });
            }
        } catch {
            void reload();
            showToast({ title: t('errors.actionFailed') });
        } finally {
            setBusyKey(null);
        }
    };

    const handleSaveRoutine = async (payload: CreateRoutineRequest, routineId?: string) => {
        setSaving(true);
        try {
            if (routineId) {
                const overview = await updateRoutine(routineId, payload);
                setData(overview);
            } else {
                const res = await createRoutine(payload);
                setData(res.overview);
            }
            setRoutineDialogOpen(false);
        } catch {
            showToast({ title: t('errors.saveFailed') });
        } finally {
            setSaving(false);
        }
    };

    const handleArchiveToggle = async (routine: RoutineItem) => {
        setSaving(true);
        try {
            const overview = await updateRoutine(routine.id, { archived: !routine.archived });
            if (showArchived) {
                await reload();
            } else {
                setData(overview);
            }
            setRoutineDialogOpen(false);
        } catch {
            showToast({ title: t('errors.saveFailed') });
        } finally {
            setSaving(false);
        }
    };

    const handleDeleteRoutine = async (routine: RoutineItem) => {
        setSaving(true);
        try {
            const overview = await deleteRoutine(routine.id);
            if (showArchived) {
                await reload();
            } else {
                setData(overview);
            }
            setRoutineDialogOpen(false);
        } catch {
            showToast({ title: t('errors.saveFailed') });
        } finally {
            setSaving(false);
        }
    };

    const handleMoveRoutine = async (routine: RoutineItem, direction: -1 | 1) => {
        const list = filteredRoutines;
        const index = list.findIndex((r) => r.id === routine.id);
        const swapIndex = index + direction;
        if (index < 0 || swapIndex < 0 || swapIndex >= list.length) return;

        // Reorder within the full active routine list
        const allIds = routines.map((r) => r.id);
        const posA = allIds.indexOf(list[index].id);
        const posB = allIds.indexOf(list[swapIndex].id);
        if (posA < 0 || posB < 0) return;
        const reordered = [...allIds];
        [reordered[posA], reordered[posB]] = [reordered[posB], reordered[posA]];

        setData((prev) => {
            if (!prev) return prev;
            const byId = new Map(prev.routines.map((r) => [r.id, r]));
            return { ...prev, routines: reordered.map((id) => byId.get(id)!).filter(Boolean) };
        });
        try {
            const overview = await reorderRoutines(reordered);
            setData(overview);
        } catch {
            void reload();
            showToast({ title: t('errors.saveFailed') });
        }
    };

    const handleSaveBin = async (payload: CreateBinScheduleRequest, binId?: string) => {
        setSaving(true);
        try {
            if (binId) {
                const overview = await updateBinSchedule(binId, payload);
                setData(overview);
            } else {
                const res = await createBinSchedule(payload);
                setData(res.overview);
            }
            setBinDialogOpen(false);
        } catch {
            showToast({ title: t('errors.saveFailed') });
        } finally {
            setSaving(false);
        }
    };

    const handleDeleteBin = async (bin: BinSchedule) => {
        setSaving(true);
        try {
            const overview = await deleteBinSchedule(bin.id);
            setData(overview);
            setBinDialogOpen(false);
        } catch {
            showToast({ title: t('errors.saveFailed') });
        } finally {
            setSaving(false);
        }
    };

    const handleMoveBin = async (binId: string, direction: -1 | 1) => {
        const index = bins.findIndex((b) => b.id === binId);
        const swapIndex = index + direction;
        if (index < 0 || swapIndex < 0 || swapIndex >= bins.length) return;
        const ids = bins.map((b) => b.id);
        [ids[index], ids[swapIndex]] = [ids[swapIndex], ids[index]];
        try {
            const overview = await reorderBinSchedules(ids);
            setData(overview);
        } catch {
            void reload();
            showToast({ title: t('errors.saveFailed') });
        }
    };

    const handleApplyPresets = async (payload: ApplyRoutinePresetsRequest) => {
        setSaving(true);
        try {
            const res = await applyRoutinePresets(payload);
            setData(res.overview);
            setPresetsOpen(false);
            showToast({
                title: t('presets.applied', { routines: res.addedRoutines, bins: res.addedBins }),
            });
        } catch {
            showToast({ title: t('errors.saveFailed') });
        } finally {
            setSaving(false);
        }
    };

    const isEmpty = Boolean(data && routines.length === 0 && bins.length === 0);

    return (
        <div className="mx-auto max-w-5xl space-y-6">
            {/* Header */}
            <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3.5">
                    <div className="section-tile flex h-12 w-12 shrink-0 items-center justify-center rounded-card">
                        <Emblem name={SECTION_EMBLEMS['/routines']} className="icon-glow h-7 w-7" />
                    </div>
                    <div className="min-w-0">
                        <h1 className="font-serif text-h1 text-foreground">{t('title')}</h1>
                        {data && (
                            <p className="text-caption capitalize text-muted-foreground">
                                {longDay(data.date)} · {data.timeZone}
                            </p>
                        )}
                    </div>
                </div>

                {isParent && (
                    <div className="flex flex-wrap items-center gap-2">
                        <Button
                            type="button"
                            size="sm"
                            onClick={() => { setEditingRoutine(null); setRoutineDialogOpen(true); }}
                        >
                            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                            {t('actions.addRoutine')}
                        </Button>
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setManageBinsOpen((open) => !open)}
                        >
                            <Trash2 className="mr-1.5 h-4 w-4" aria-hidden="true" />
                            {t('actions.bins')}
                        </Button>
                        <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setPresetsOpen(true)}
                        >
                            <SlidersHorizontal className="mr-1.5 h-4 w-4" aria-hidden="true" />
                            {t('actions.presets')}
                        </Button>
                        {routines.length > 0 && (
                            <Button
                                type="button"
                                variant={manageMode ? 'primary' : 'secondary'}
                                size="sm"
                                onClick={() => setManageMode((on) => !on)}
                            >
                                <ArrowUpDown className="mr-1.5 h-4 w-4" aria-hidden="true" />
                                {manageMode ? t('actions.doneManaging') : t('actions.manage')}
                            </Button>
                        )}
                    </div>
                )}
            </header>

            {status === 'loading' && !data && (
                <div className="flex justify-center py-16 text-muted-foreground" role="status">
                    <Loader2 className="h-8 w-8 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                </div>
            )}

            {status === 'error' && !data && (
                <section className="glass-card flex flex-col items-start gap-3 p-6" role="alert">
                    <p className="text-body text-muted-foreground">{t('errors.loadFailed')}</p>
                    <Button type="button" variant="secondary" onClick={() => { void reload(); }}>
                        <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                        {t('actions.retry')}
                    </Button>
                </section>
            )}

            {data && (
                <>
                    {/* Bin Night Banner */}
                    {data.binNight && (
                        <BinNightBanner
                            binNight={data.binNight}
                            followingBinNight={data.followingBinNight}
                            variant="page"
                            busy={busyKey === 'bins'}
                            onToggleBinsOut={(date, out) => { void handleToggleBinsOut(date, out); }}
                            onManageBins={isParent ? () => setManageBinsOpen((open) => !open) : undefined}
                        />
                    )}

                    {/* Bin Rotations Management Panel (parents) */}
                    {isParent && manageBinsOpen && (
                        <section className="glass-card space-y-4 p-5 sm:p-6">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <h2 className="font-serif text-h2 text-foreground">{t('bins.manageTitle')}</h2>
                                    <p className="text-caption text-muted-foreground">{t('bins.manageHint')}</p>
                                </div>
                                <Button
                                    type="button"
                                    size="sm"
                                    onClick={() => { setEditingBin(null); setBinDialogOpen(true); }}
                                >
                                    <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                                    {t('bins.addBin')}
                                </Button>
                            </div>

                            {bins.length === 0 ? (
                                <p className="text-caption text-muted-foreground">{t('bins.empty')}</p>
                            ) : (
                                <ul className="space-y-2">
                                    {bins.map((bin, idx) => (
                                        <li
                                            key={bin.id}
                                            className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface-2/40 px-4 py-3"
                                        >
                                            <div className="flex min-w-0 flex-wrap items-center gap-3">
                                                <BinLidBadge name={bin.name} lidColor={bin.lidColor} size="sm" />
                                                <span className="text-caption text-muted-foreground">
                                                    {t(`weekdays.${bin.collectionWeekday}`)} · {t(`bins.cadence.${bin.cadence}`)} · {t('bins.nextShort', { day: longDay(bin.nextCollectionDate) })}
                                                </span>
                                            </div>
                                            <div className="flex items-center gap-1">
                                                <button
                                                    type="button"
                                                    disabled={idx === 0}
                                                    onClick={() => { void handleMoveBin(bin.id, -1); }}
                                                    aria-label={t('actions.moveUp', { name: bin.name })}
                                                    className="focus-circe-gold flex h-11 w-11 items-center justify-center rounded-input text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-30"
                                                >
                                                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={idx === bins.length - 1}
                                                    onClick={() => { void handleMoveBin(bin.id, 1); }}
                                                    aria-label={t('actions.moveDown', { name: bin.name })}
                                                    className="focus-circe-gold flex h-11 w-11 items-center justify-center rounded-input text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-30"
                                                >
                                                    <ArrowDown className="h-4 w-4" aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => { setEditingBin(bin); setBinDialogOpen(true); }}
                                                    aria-label={t('actions.edit', { name: bin.name })}
                                                    className="focus-circe-gold flex h-11 w-11 items-center justify-center rounded-input text-muted-foreground hover:bg-surface-2 hover:text-foreground"
                                                >
                                                    <Pencil className="h-4 w-4" aria-hidden="true" />
                                                </button>
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>
                    )}

                    {/* Empty First-Run Starter Presets */}
                    {isEmpty ? (
                        <StarterPresetsPanel
                            saving={saving}
                            isParent={isParent}
                            onApply={handleApplyPresets}
                        />
                    ) : (
                        <>
                            {/* Category Filter Tabs */}
                            {routines.length > 0 && (
                                <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={t('filters.label')}>
                                    {FILTERS.map((f) => {
                                        const active = filter === f;
                                        return (
                                            <button
                                                key={f}
                                                type="button"
                                                role="tab"
                                                aria-selected={active}
                                                onClick={() => setFilter(f)}
                                                className={`text-caption ${cn(
                                                    'focus-circe-gold inline-flex min-h-11 items-center gap-2 rounded-pill border px-4 font-semibold transition-colors',
                                                    active
                                                        ? 'border-primary bg-primary-soft text-primary'
                                                        : 'border-border bg-surface-2/40 text-muted-foreground hover:text-foreground',
                                                )}`}
                                            >
                                                <span>{t(`filters.${f}`)}</span>
                                                {pendingCounts[f] > 0 && (
                                                    <span className="text-micro rounded-full bg-background/60 px-2 py-0.5 tabular-nums text-foreground">
                                                        {pendingCounts[f]}
                                                    </span>
                                                )}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}

                            {/* Routine Tiles Grid */}
                            {filteredRoutines.length === 0 ? (
                                <section className="glass-card p-6 text-center">
                                    <p className="text-body text-muted-foreground">
                                        {routines.length === 0 ? t('emptyRoutines') : t('emptyCategory')}
                                    </p>
                                    {isParent && routines.length === 0 && (
                                        <Button
                                            type="button"
                                            className="mt-4"
                                            onClick={() => { setEditingRoutine(null); setRoutineDialogOpen(true); }}
                                        >
                                            <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                                            {t('actions.addRoutine')}
                                        </Button>
                                    )}
                                </section>
                            ) : (
                                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                    {filteredRoutines.map((routine, idx) => (
                                        <RoutineTile
                                            key={routine.id}
                                            routine={routine}
                                            manageMode={manageMode && isParent}
                                            isFirst={idx === 0}
                                            isLast={idx === filteredRoutines.length - 1}
                                            busyKey={busyKey}
                                            onCheckIn={(r, slot, date) => { void handleCheckIn(r, slot, date); }}
                                            onUndo={(r, slot, date) => { void handleUndo(r, slot, date); }}
                                            onEdit={(r) => { setEditingRoutine(r); setRoutineDialogOpen(true); }}
                                            onMoveUp={(r) => { void handleMoveRoutine(r, -1); }}
                                            onMoveDown={(r) => { void handleMoveRoutine(r, 1); }}
                                        />
                                    ))}
                                </div>
                            )}

                            {/* Archived Routines Toggle */}
                            {isParent && data.archivedCount > 0 && (
                                <div className="space-y-3 pt-2">
                                    <button
                                        type="button"
                                        onClick={() => setShowArchived((s) => !s)}
                                        className="focus-circe-gold inline-flex min-h-11 items-center gap-2 rounded-input px-2 text-caption font-medium text-muted-foreground hover:text-foreground"
                                    >
                                        <Archive className="h-4 w-4" aria-hidden="true" />
                                        {showArchived
                                            ? t('actions.hideArchived')
                                            : t('actions.showArchived', { count: data.archivedCount })}
                                    </button>
                                    {showArchived && archivedRoutines.length > 0 && (
                                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                            {archivedRoutines.map((routine) => (
                                                <div
                                                    key={routine.id}
                                                    className="glass-card flex items-center justify-between gap-3 p-4 opacity-80"
                                                >
                                                    <span className="truncate font-serif text-body text-foreground">
                                                        {routine.name}
                                                    </span>
                                                    <Button
                                                        type="button"
                                                        variant="secondary"
                                                        size="sm"
                                                        disabled={saving}
                                                        onClick={() => { void handleArchiveToggle(routine); }}
                                                    >
                                                        <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />
                                                        {t('actions.restore')}
                                                    </Button>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                        </>
                    )}
                </>
            )}

            {/* Dialogs */}
            <RoutineFormDialog
                open={routineDialogOpen}
                onOpenChange={setRoutineDialogOpen}
                routine={editingRoutine}
                saving={saving}
                onSave={handleSaveRoutine}
                onArchiveToggle={handleArchiveToggle}
                onDelete={handleDeleteRoutine}
            />

            <BinScheduleDialog
                open={binDialogOpen}
                onOpenChange={setBinDialogOpen}
                bin={editingBin}
                todayDate={data?.date ?? new Date().toISOString().slice(0, 10)}
                saving={saving}
                onSave={handleSaveBin}
                onDelete={handleDeleteBin}
            />

            <Dialog
                open={presetsOpen}
                onOpenChange={setPresetsOpen}
                title={t('presets.dialogTitle')}
            >
                <StarterPresetsPanel
                    inset
                    saving={saving}
                    isParent={isParent}
                    onApply={handleApplyPresets}
                />
            </Dialog>
        </div>
    );
};

export default Routines;
