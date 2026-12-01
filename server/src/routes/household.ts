import { Router } from 'express';
import { query } from '../db';
import { authMiddleware, requireParent, AuthRequest } from '../middleware/auth';
import { broadcast } from '../lib/broadcaster';
import logger from '../lib/logger';
import {
    applyHouseholdPreferencesUpdate,
    parseHouseholdPreferences,
} from '../lib/householdPreferences';

/**
 * Circe's household preferences (lib/householdPreferences): units, currency,
 * clock and date order, Kiosk cards and quiet hours. Family-wide, so they live
 * on the owner's row (req.userId is the owner) and every member, children and
 * the Kiosk included, reads the same ones. Parents change them; every open
 * screen hears about it over the WebSocket and re-renders in the new units.
 */

const router = Router();
router.use(authMiddleware);

const load = async (familyId: string) => {
    const result = await query('SELECT household_prefs FROM users WHERE id = $1', [familyId]);
    return parseHouseholdPreferences(result.rows[0]?.household_prefs);
};

const failed = (res: import('express').Response, event: string, error: unknown) => {
    logger.error(event, { error: error instanceof Error ? error.message : String(error) });
    res.status(500).json({ success: false, error: 'Internal server error' });
};

// GET /api/household/preferences
router.get('/preferences', async (req: AuthRequest, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, data: await load(req.userId!) });
    } catch (error) {
        failed(res, 'household.read_failed', error);
    }
});

// PUT /api/household/preferences (parents)
// body: { units?: Partial<HouseholdUnits>, kiosk?: { cards?: {...}, quietHours?: {...} } }
router.put('/preferences', requireParent, async (req: AuthRequest, res) => {
    try {
        const current = await load(req.userId!);
        const update = applyHouseholdPreferencesUpdate(current, req.body);
        if (!update.ok) return res.status(400).json({ success: false, error: update.error });
        // users.currency stays in step on the owner's row: the server still
        // reads it there (pocket money, the family export).
        await query('UPDATE users SET household_prefs = $1, currency = $2 WHERE id = $3', [
            JSON.stringify(update.preferences),
            update.preferences.units.currency,
            req.userId,
        ]);
        broadcast(req.userId!, { type: 'update', entity: 'household', action: 'updated' });
        return res.json({ success: true, data: update.preferences });
    } catch (error) {
        return failed(res, 'household.update_failed', error);
    }
});

export default router;
