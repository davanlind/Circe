import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import type {
    BriefingTestPushError,
    BriefingTestPushResult,
    MorningBriefingResponse,
    MorningBriefingSettings,
} from '@openfamily/shared';
import { authMiddleware, requireParent, type AuthRequest } from '../middleware/auth';
import { broadcast } from '../lib/broadcaster';
import logger from '../lib/logger';
import { isPushConfigured } from '../lib/pushService';
import { dayInZone } from '../lib/timeZone';
import { buildBriefing } from '../services/briefing/build';
import { summaryFor, sendBriefingPush } from '../services/briefing/scheduler';
import {
    SettingsUpdateSchema,
    TestPushSchema,
    dismissForToday,
    loadBriefingSettings,
    saveBriefingSettings,
    undismiss,
} from '../services/briefing/settings';
import { issuesOf, type ValidationIssue } from '../services/castSpell/schemas';

// Circe Morning Briefing (services/briefing).
//
//   GET  /api/circe/briefing/today          MorningBriefingResponse: today's briefing and the settings
//   GET  /api/circe/briefing/settings       MorningBriefingSettings
//   PUT  /api/circe/briefing/settings       MorningBriefingSettingsUpdate (parents)
//   POST /api/circe/briefing/dismiss        hides the Kiosk card for the rest of the day, for everyone
//   POST /api/circe/briefing/undismiss      brings it back the same day (the Kiosk's Undo)
//   POST /api/circe/briefing/test-push      BriefingTestPushRequest: today's push, to this device only
//
// Every member may read the briefing, dismiss it and test the push on their
// own device; parents choose what it holds and when it is sent.

const router = Router();
router.use(authMiddleware);

/** A screen waits this long for Gemini's summary, then shows the plain one and hears when it is ready. */
const SCREEN_AI_WAIT_MS = 1_200;
/** The test push waits a little longer, as the daily push does. */
const TEST_AI_WAIT_MS = 8_000;

// A test asks the push service (and perhaps Gemini): a few a minute is plenty.
const testPushLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests. Please try again later.' },
});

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

const refuse = (res: Response, status: number, error: BriefingTestPushError) => res.status(status).json({ success: false, error });

const changed = (familyId: string) => broadcast(familyId, { type: 'update', entity: 'briefing', action: 'updated' });

router.get('/today', async (req: AuthRequest, res) => {
    try {
        const familyId = req.userId!;
        const { briefing, settings } = await buildBriefing(familyId, { summarise: summaryFor(familyId, SCREEN_AI_WAIT_MS) });
        const data: MorningBriefingResponse = { briefing, settings };
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, data });
    } catch (error) {
        return failed(res, 'briefing.read_failed', error);
    }
});

router.get('/settings', async (req: AuthRequest, res) => {
    try {
        const data: MorningBriefingSettings = (await loadBriefingSettings(req.userId!)).settings;
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, data });
    } catch (error) {
        return failed(res, 'briefing.settings_read_failed', error);
    }
});

router.put('/settings', requireParent, async (req: AuthRequest, res) => {
    try {
        const parsed = SettingsUpdateSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));
        const familyId = req.userId!;
        await saveBriefingSettings(familyId, parsed.data, req.actualUserId);
        changed(familyId);
        const data: MorningBriefingSettings = (await loadBriefingSettings(familyId)).settings;
        return res.json({ success: true, data });
    } catch (error) {
        return failed(res, 'briefing.settings_save_failed', error);
    }
});

const todayOf = async (familyId: string): Promise<string> =>
    dayInZone(new Date(), (await loadBriefingSettings(familyId)).settings.timeZone);

router.post('/dismiss', async (req: AuthRequest, res) => {
    try {
        const familyId = req.userId!;
        const today = await todayOf(familyId);
        await dismissForToday(familyId, today, req.actualUserId);
        changed(familyId);
        return res.json({ success: true, data: { dismissedDate: today } });
    } catch (error) {
        return failed(res, 'briefing.dismiss_failed', error);
    }
});

router.post('/undismiss', async (req: AuthRequest, res) => {
    try {
        const familyId = req.userId!;
        await undismiss(familyId, await todayOf(familyId));
        changed(familyId);
        return res.json({ success: true });
    } catch (error) {
        return failed(res, 'briefing.undismiss_failed', error);
    }
});

// Today's push, as it would be sent, to the device that asked. Works whether
// or not the daily push is on, and never counts as the day's push.
router.post('/test-push', testPushLimiter, async (req: AuthRequest, res) => {
    try {
        const parsed = TestPushSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));
        if (!isPushConfigured()) return refuse(res, 503, 'push_not_configured');
        const familyId = req.userId!;
        const { briefing } = await buildBriefing(familyId, { summarise: summaryFor(familyId, TEST_AI_WAIT_MS) });
        const delivery = await sendBriefingPush(familyId, briefing, parsed.data.endpoint);
        if (delivery.targets === 0) return refuse(res, 404, 'not_subscribed');
        if (delivery.delivered === 0) return refuse(res, 502, 'push_failed');
        const data: BriefingTestPushResult = { delivered: delivery.delivered, title: briefing.push.title, body: briefing.push.body };
        return res.json({ success: true, data });
    } catch (error) {
        return failed(res, 'briefing.test_push_failed', error);
    }
});

export default router;
