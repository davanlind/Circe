import { Router } from 'express';
import { query } from '../db';
import { authMiddleware, requireParent, AuthRequest } from '../middleware/auth';
import { broadcast } from '../lib/broadcaster';
import logger from '../lib/logger';
import {
    applyFlightSettingsUpdate,
    BROWSE_RADIUS_KM,
    flightsSnapshot,
    MAX_ALERT_RADIUS_KM,
    MIN_ALERT_RADIUS_KM,
    parseFlightSettings,
    startSimulation,
    stopSimulation,
} from '../lib/flightTracker';

/**
 * Circe's live overhead flight tracker (lib/flightTracker).
 *
 * Reading is open to every member of the family, children included, the same
 * way the Kiosk reads the schedule and the weather: the Kiosk and the Flights
 * page call GET /api/flights every 10 seconds while they are on screen, and
 * that is what keeps the server polling. Settings are changed by parents.
 */

const router = Router();
router.use(authMiddleware);

/** Family-wide: always read on the owner's row (req.userId is the owner). */
const loadSettings = async (familyId: string) => {
    const result = await query('SELECT flight_tracker FROM users WHERE id = $1', [familyId]);
    return parseFlightSettings(result.rows[0]?.flight_tracker);
};

const failed = (res: import('express').Response, event: string, error: unknown) => {
    logger.error(event, { error: error instanceof Error ? error.message : String(error) });
    res.status(500).json({ success: false, error: 'Internal server error' });
};

// GET /api/flights?zone=alert|browse
// The aircraft around home (browse: within 25 km; alert: only those inside the
// Kiosk alert radius), the settings, and any test flyover in progress.
router.get('/', async (req: AuthRequest, res) => {
    try {
        const zone = req.query.zone === 'alert' ? 'alert' : 'browse';
        const settings = await loadSettings(req.userId!);
        const snapshot = await flightsSnapshot(req.userId!, settings, zone);
        res.set('Cache-Control', 'no-store');
        res.json({ success: true, data: snapshot });
    } catch (error) {
        failed(res, 'flights.read_failed', error);
    }
});

// GET /api/flights/settings
router.get('/settings', async (req: AuthRequest, res) => {
    try {
        res.json({
            success: true,
            data: {
                settings: await loadSettings(req.userId!),
                browseRadiusKm: BROWSE_RADIUS_KM,
                limits: { minRadiusKm: MIN_ALERT_RADIUS_KM, maxRadiusKm: MAX_ALERT_RADIUS_KM },
            },
        });
    } catch (error) {
        failed(res, 'flights.settings_read_failed', error);
    }
});

// PUT /api/flights/settings - body: { enabled?, latitude?, longitude?, radiusKm? } (parents)
router.put('/settings', requireParent, async (req: AuthRequest, res) => {
    try {
        const current = await loadSettings(req.userId!);
        const update = applyFlightSettingsUpdate(current, req.body);
        if (!update.ok) return res.status(400).json({ success: false, error: update.error });
        await query('UPDATE users SET flight_tracker = $1 WHERE id = $2', [JSON.stringify(update.settings), req.userId]);
        // The Kiosk picks up a new home, radius or switch at once.
        broadcast(req.userId!, { type: 'update', entity: 'flights', action: 'updated' });
        return res.json({ success: true, data: { settings: update.settings } });
    } catch (error) {
        return failed(res, 'flights.settings_update_failed', error);
    }
});

// POST /api/flights/simulate - body: { preset?: string }
// Test Overhead Flyover: a made-up aircraft crosses the alert zone at its real
// speed and heading, so the Kiosk overlay can be checked at any time. Any
// member may start one; it touches no data and calls no outside service.
router.post('/simulate', async (req: AuthRequest, res) => {
    try {
        const settings = await loadSettings(req.userId!);
        const simulation = startSimulation(req.userId!, (req.body ?? {}).preset, settings);
        if (!simulation) return res.status(400).json({ success: false, error: 'unknown_preset' });
        broadcast(req.userId!, { type: 'update', entity: 'flights', action: 'created' });
        const snapshot = await flightsSnapshot(req.userId!, settings, 'browse');
        return res.json({ success: true, data: snapshot });
    } catch (error) {
        return failed(res, 'flights.simulate_failed', error);
    }
});

// DELETE /api/flights/simulate - ends the test flyover early.
router.delete('/simulate', async (req: AuthRequest, res) => {
    stopSimulation(req.userId!);
    broadcast(req.userId!, { type: 'update', entity: 'flights', action: 'deleted' });
    res.json({ success: true });
});

export default router;
