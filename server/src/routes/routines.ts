import { Router, type Response } from 'express';
import type {
    ApplyRoutinePresetsResult,
    BinOutToggleResult,
    RoutineCheckInResult,
    RoutineUndoResult,
    RoutinesOverview,
} from '@openfamily/shared';
import { authMiddleware, requireParent, type AuthRequest } from '../middleware/auth';
import { broadcast, type WsAction } from '../lib/broadcaster';
import logger from '../lib/logger';
import { issuesOf, type ValidationIssue } from '../services/castSpell/schemas';
import {
    daysBetweenDays,
    localClockOf,
    resolveSlotKey,
    resolveTargetDate,
} from '../services/routines/schedule';
import {
    ApplyRoutinePresetsSchema,
    BinOutToggleSchema,
    CreateBinScheduleSchema,
    CreateRoutineSchema,
    ReorderIdsSchema,
    RoutineCheckInSchema,
    UpdateBinScheduleSchema,
    UpdateRoutineSchema,
    UuidSchema,
} from '../services/routines/schemas';
import {
    applyStarterPresets,
    checkInRoutine,
    createBinSchedule,
    createRoutine,
    deleteBinSchedule,
    deleteRoutine,
    findRoutine,
    loadFamilyTimeZone,
    loadRoutinesOverview,
    reorderBinSchedules,
    reorderRoutines,
    toggleBinsOut,
    undoRoutineCheckIn,
    updateBinSchedule,
    updateRoutine,
} from '../services/routines/store';

// Circe Daily Routines, Pet Care & Bin Night Tracker (/api/circe/routines).
// 100% local, zero AI calls. Every check-in, undo, bin-out toggle and setting
// change broadcasts `routines` over Circe's WebSocket so Kiosk and phones sync
// immediately without refreshing.
//
// Literal routes come BEFORE parameterised /:id routes so Express never matches
// "reorder", "presets", or "bins" as a UUID.

const router = Router();
router.use(authMiddleware);

const failed = (res: Response, event: string, error: unknown) => {
    logger.error(event, { error: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ success: false, error: 'Internal server error' });
};

const invalid = (res: Response, issues: ValidationIssue[]) => res.status(400).json({
    success: false,
    error: 'invalid_request',
    message: issues.map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message)).join('; '),
    issues,
});

const notify = (familyId: string, action: WsAction = 'updated') => {
    broadcast(familyId, { type: 'update', entity: 'routines', action });
};

const parseUuid = (value: unknown, res: Response, field = 'id'): string | null => {
    const parsed = UuidSchema.safeParse(value);
    if (!parsed.success) {
        invalid(res, [{ path: field, message: 'invalid identifier' }]);
        return null;
    }
    return parsed.data;
};

router.get('/', async (req: AuthRequest, res) => {
    try {
        const includeArchived = req.query.includeArchived === 'true' || req.query.includeArchived === '1';
        const data: RoutinesOverview = await loadRoutinesOverview(req.userId!, { includeArchived });
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, data });
    } catch (error) {
        return failed(res, 'routines.read_failed', error);
    }
});

router.post('/', requireParent, async (req: AuthRequest, res) => {
    try {
        const parsed = CreateRoutineSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));

        const familyId = req.userId!;
        const created = await createRoutine(familyId, req.actualUserId, {
            name: parsed.data.name,
            category: parsed.data.category,
            icon: parsed.data.icon,
            scheduleType: parsed.data.scheduleType,
            weeklyWeekday: parsed.data.weeklyWeekday ?? null,
            dueByTime: parsed.data.dueByTime ?? null,
            dueByTimePm: parsed.data.dueByTimePm ?? null,
            pinToKiosk: parsed.data.pinToKiosk ?? true,
        });
        if (!created.ok) {
            return res.status(400).json({ success: false, error: created.error });
        }
        notify(familyId, 'created');
        const overview = await loadRoutinesOverview(familyId);
        return res.status(201).json({ success: true, data: { id: created.id, overview } });
    } catch (error) {
        return failed(res, 'routines.create_failed', error);
    }
});

router.put('/reorder', requireParent, async (req: AuthRequest, res) => {
    try {
        const parsed = ReorderIdsSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));
        const familyId = req.userId!;
        await reorderRoutines(familyId, parsed.data.ids, () => notify(familyId, 'updated'));
        const overview = await loadRoutinesOverview(familyId);
        return res.json({ success: true, data: overview });
    } catch (error) {
        return failed(res, 'routines.reorder_failed', error);
    }
});

router.post('/presets', requireParent, async (req: AuthRequest, res) => {
    try {
        const parsed = ApplyRoutinePresetsSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));
        const familyId = req.userId!;
        const zone = await loadFamilyTimeZone(familyId);
        const today = localClockOf(new Date(), zone).localDate;

        const applied = await applyStarterPresets(
            familyId,
            req.actualUserId,
            parsed.data.presetKeys,
            {
                binCollectionWeekday: parsed.data.binCollectionWeekday,
                recyclingThisWeek: parsed.data.recyclingThisWeek,
                today,
            },
            () => notify(familyId, 'created'),
        );
        const overview = await loadRoutinesOverview(familyId);
        const data: ApplyRoutinePresetsResult = { ...applied, overview };
        return res.status(201).json({ success: true, data });
    } catch (error) {
        return failed(res, 'routines.presets_failed', error);
    }
});

router.post('/bins', requireParent, async (req: AuthRequest, res) => {
    try {
        const parsed = CreateBinScheduleSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));
        const familyId = req.userId!;
        const created = await createBinSchedule(familyId, req.actualUserId, {
            name: parsed.data.name,
            lidColor: parsed.data.lidColor,
            collectionWeekday: parsed.data.collectionWeekday,
            cadence: parsed.data.cadence,
            anchorDate: parsed.data.anchorDate ?? null,
        });
        if (!created.ok) {
            return res.status(400).json({ success: false, error: created.error });
        }
        notify(familyId, 'created');
        const overview = await loadRoutinesOverview(familyId);
        return res.status(201).json({ success: true, data: { id: created.id, overview } });
    } catch (error) {
        return failed(res, 'routines.bin_create_failed', error);
    }
});

router.put('/bins/reorder', requireParent, async (req: AuthRequest, res) => {
    try {
        const parsed = ReorderIdsSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));
        const familyId = req.userId!;
        await reorderBinSchedules(familyId, parsed.data.ids, () => notify(familyId, 'updated'));
        const overview = await loadRoutinesOverview(familyId);
        return res.json({ success: true, data: overview });
    } catch (error) {
        return failed(res, 'routines.bin_reorder_failed', error);
    }
});

router.put('/bins/out', async (req: AuthRequest, res) => {
    try {
        const parsed = BinOutToggleSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));

        const familyId = req.userId!;
        const zone = await loadFamilyTimeZone(familyId);
        const today = localClockOf(new Date(), zone).localDate;
        const delta = daysBetweenDays(today, parsed.data.collectionDate);
        if (delta < -7 || delta > 21) {
            return invalid(res, [{ path: 'collectionDate', message: 'collectionDate is out of range' }]);
        }

        const { changed } = await toggleBinsOut(
            familyId,
            parsed.data.collectionDate,
            parsed.data.binsOut,
            req.actualUserId,
        );
        if (changed) notify(familyId, 'updated');
        const overview = await loadRoutinesOverview(familyId);
        const data: BinOutToggleResult = { changed, overview };
        return res.json({ success: true, data });
    } catch (error) {
        return failed(res, 'routines.bins_out_failed', error);
    }
});

router.put('/bins/:binId', requireParent, async (req: AuthRequest, res) => {
    try {
        const binId = parseUuid(req.params.binId, res, 'binId');
        if (!binId) return;
        const parsed = UpdateBinScheduleSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));

        const familyId = req.userId!;
        const outcome = await updateBinSchedule(familyId, binId, parsed.data);
        if (outcome.status === 'not_found') {
            return res.status(404).json({ success: false, error: 'Bin schedule not found' });
        }
        if (outcome.status === 'anchor_required') {
            return invalid(res, [{ path: 'anchorDate', message: 'anchorDate is required for fortnightly bins' }]);
        }
        notify(familyId, 'updated');
        const overview = await loadRoutinesOverview(familyId);
        return res.json({ success: true, data: overview });
    } catch (error) {
        return failed(res, 'routines.bin_update_failed', error);
    }
});

router.delete('/bins/:binId', requireParent, async (req: AuthRequest, res) => {
    try {
        const binId = parseUuid(req.params.binId, res, 'binId');
        if (!binId) return;
        const familyId = req.userId!;
        const deleted = await deleteBinSchedule(familyId, binId);
        if (!deleted) {
            return res.status(404).json({ success: false, error: 'Bin schedule not found' });
        }
        notify(familyId, 'deleted');
        const overview = await loadRoutinesOverview(familyId);
        return res.json({ success: true, data: overview });
    } catch (error) {
        return failed(res, 'routines.bin_delete_failed', error);
    }
});

router.put('/:id', requireParent, async (req: AuthRequest, res) => {
    try {
        const id = parseUuid(req.params.id, res);
        if (!id) return;
        const parsed = UpdateRoutineSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));

        const familyId = req.userId!;
        const updated = await updateRoutine(familyId, id, parsed.data);
        if (!updated) {
            return res.status(404).json({ success: false, error: 'Routine not found' });
        }
        notify(familyId, 'updated');
        const overview = await loadRoutinesOverview(familyId);
        return res.json({ success: true, data: overview });
    } catch (error) {
        return failed(res, 'routines.update_failed', error);
    }
});

router.delete('/:id', requireParent, async (req: AuthRequest, res) => {
    try {
        const id = parseUuid(req.params.id, res);
        if (!id) return;
        const familyId = req.userId!;
        const deleted = await deleteRoutine(familyId, id);
        if (!deleted) {
            return res.status(404).json({ success: false, error: 'Routine not found' });
        }
        notify(familyId, 'deleted');
        const overview = await loadRoutinesOverview(familyId);
        return res.json({ success: true, data: overview });
    } catch (error) {
        return failed(res, 'routines.delete_failed', error);
    }
});

router.post('/:id/check-in', async (req: AuthRequest, res) => {
    try {
        const id = parseUuid(req.params.id, res);
        if (!id) return;
        const parsed = RoutineCheckInSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));

        const familyId = req.userId!;
        const routine = await findRoutine(familyId, id);
        if (!routine || routine.archived) {
            return res.status(404).json({ success: false, error: 'Routine not found' });
        }
        const slotKey = resolveSlotKey(routine.schedule_type, parsed.data.slotKey);
        if (!slotKey) {
            return invalid(res, [{ path: 'slotKey', message: `slotKey does not match scheduleType ${routine.schedule_type}` }]);
        }

        const zone = await loadFamilyTimeZone(familyId);
        const today = localClockOf(new Date(), zone).localDate;
        const localDate = resolveTargetDate(routine.schedule_type, today, parsed.data.localDate);
        if (!localDate) {
            return invalid(res, [{ path: 'localDate', message: 'localDate is invalid or out of range' }]);
        }

        const { alreadyCompleted } = await checkInRoutine(familyId, id, slotKey, localDate, req.actualUserId);
        if (!alreadyCompleted) notify(familyId, 'updated');
        const overview = await loadRoutinesOverview(familyId);
        const data: RoutineCheckInResult = { alreadyCompleted, overview };
        return res.json({ success: true, data });
    } catch (error) {
        return failed(res, 'routines.check_in_failed', error);
    }
});

router.delete('/:id/check-in', async (req: AuthRequest, res) => {
    try {
        const id = parseUuid(req.params.id, res);
        if (!id) return;

        // Accept query params primarily (RESTful DELETE), falling back to JSON body.
        const rawInput = {
            slotKey: typeof req.query.slotKey === 'string' ? req.query.slotKey : req.body?.slotKey,
            localDate: typeof req.query.localDate === 'string' ? req.query.localDate : req.body?.localDate,
        };
        const parsed = RoutineCheckInSchema.safeParse(rawInput);
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));

        const familyId = req.userId!;
        const routine = await findRoutine(familyId, id);
        if (!routine) {
            return res.status(404).json({ success: false, error: 'Routine not found' });
        }
        const slotKey = resolveSlotKey(routine.schedule_type, parsed.data.slotKey);
        if (!slotKey) {
            return invalid(res, [{ path: 'slotKey', message: `slotKey does not match scheduleType ${routine.schedule_type}` }]);
        }

        const zone = await loadFamilyTimeZone(familyId);
        const today = localClockOf(new Date(), zone).localDate;
        const localDate = resolveTargetDate(routine.schedule_type, today, parsed.data.localDate);
        if (!localDate) {
            return invalid(res, [{ path: 'localDate', message: 'localDate is invalid or out of range' }]);
        }

        const { removed } = await undoRoutineCheckIn(familyId, id, slotKey, localDate);
        if (removed) notify(familyId, 'updated');
        const overview = await loadRoutinesOverview(familyId);
        const data: RoutineUndoResult = { removed, overview };
        return res.json({ success: true, data });
    } catch (error) {
        return failed(res, 'routines.undo_failed', error);
    }
});

export default router;
