import { Router } from 'express';
import { z } from 'zod';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { BeachLookupError, lookupBeach } from '../lib/beachLookup';
import logger from '../lib/logger';

// Circe: where a beach is.
//
//   POST /api/circe/beaches/lookup   { name, region? } → BeachLookupResult
//        Victoria, Australia unless the region names another state. 502
//        lookup_unavailable when neither OpenStreetMap nor Open-Meteo answered.
//
// Asked by a tap on "Find beach", never while someone types (see lib/beachLookup).
// The beaches themselves are saved by /api/spells/beaches.

const router = Router();
router.use(authMiddleware);

export const BeachLookupSchema = z.object({
    name: z.string().trim().min(2).max(120),
    region: z.string().trim().max(120).nullish(),
});

router.post('/lookup', async (req: AuthRequest, res) => {
    const parsed = BeachLookupSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
        return res.status(400).json({ success: false, error: `invalid_${String(parsed.error.issues[0]?.path[0] ?? 'payload')}` });
    }
    try {
        return res.json({ success: true, data: await lookupBeach(parsed.data.name, parsed.data.region) });
    } catch (error) {
        if (error instanceof BeachLookupError) return res.status(502).json({ success: false, error: 'lookup_unavailable' });
        logger.error('beaches.lookup_error', { error: error instanceof Error ? error.message : String(error) });
        return res.status(500).json({ success: false, error: 'Internal server error' });
    }
});

export default router;
