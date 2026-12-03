import { Router, type Response } from 'express';
import { z } from 'zod';
import { query } from '../db';
import { authMiddleware, requireParent, AuthRequest } from '../middleware/auth';
import { broadcast } from '../lib/broadcaster';
import logger from '../lib/logger';
import {
    MAX_BEACHES,
    MAX_RULES,
    activeBanners,
    beachDayOverview,
    beachWriteOf,
    castSpells,
    dismissBanner,
    endRuleBanners,
    getRule,
    homeForecast,
    insertBeach,
    listRules,
    loadBeaches,
    loadRuleWrite,
    testSpell,
    validateBeachInput,
    validateRuleInput,
} from '../lib/spells';
import { isDay } from '../services/ai/receipt';
import { suggestForFamily } from '../services/beachSuggestions';

// Circe Spells (lib/spells, lib/beachDay) and Favourite Beaches.
//
//   GET    /api/spells/rules                 SpellRule[] (each with what it sees now)
//   POST   /api/spells/rules                 parents; SpellRuleInput → SpellRule (cast at once if due)
//   PUT    /api/spells/rules/:id             parents; partial SpellRuleInput
//   DELETE /api/spells/rules/:id             parents
//   POST   /api/spells/rules/:id/test        parents; SpellTestResult (a Kiosk banner for 10 min, no to-do)
//   GET    /api/spells/banners               SpellBanner[] live on the Kiosk
//   POST   /api/spells/banners/:id/dismiss   any member, for the whole family
//   GET    /api/spells/forecast              SpellForecast at home
//   GET    /api/spells/beach-day             BeachDayOverview, with the live conditions at every beach
//                                            (?refresh=1 asks Open-Meteo again, once a minute at most)
//   GET    /api/spells/beaches               FavouriteBeach[]
//   POST   /api/spells/beaches               FavouriteBeachInput → FavouriteBeach
//   PUT    /api/spells/beaches/:id           partial FavouriteBeachInput
//   DELETE /api/spells/beaches/:id
//   POST   /api/spells/beaches/suggest       BeachSuggestionsRequest → BeachSuggestionsResult (Gemini, else
//                                            Circe's list), each with its live conditions
//
// Finding where a beach is: POST /api/circe/beaches/lookup (routes/beachLookup).
//
// Rules change what the whole household is told and add to-dos, so parents
// write them. Beaches are everyone's, like the shopping list.

const router = Router();
router.use(authMiddleware);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const failed = (res: Response, error: unknown, context: string) => {
    logger.error(`spells.${context}_error`, { error: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ success: false, error: 'Internal server error' });
};

const changed = (familyId: string) => broadcast(familyId, { type: 'update', entity: 'spells', action: 'updated' });

/** Casts a saved rule if it is due, without failing the save when the forecast cannot be read. */
const castQuietly = async (familyId: string, ruleId: string) => {
    try {
        await castSpells(familyId, new Date(), { ruleId });
    } catch (error) {
        logger.warn('spells.cast_after_save_failed', { error: error instanceof Error ? error.message : String(error) });
    }
};

// ─── Rules ─────────────────────────────────────────────────────────────────

router.get('/rules', async (req: AuthRequest, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, data: await listRules(req.userId!) });
    } catch (error) {
        return failed(res, error, 'rules_list');
    }
});

router.post('/rules', requireParent, async (req: AuthRequest, res) => {
    try {
        const checked = validateRuleInput(req.body, null);
        if (!checked.ok) return res.status(400).json({ success: false, error: checked.error });
        const count = await query('SELECT count(*)::int AS n FROM spell_rules WHERE user_id = $1', [req.userId]);
        if ((count.rows[0]?.n ?? 0) >= MAX_RULES) return res.status(400).json({ success: false, error: 'too_many_rules' });
        const { rule } = checked;
        const created = await query(
            `INSERT INTO spell_rules (user_id, enabled, name, trigger_type, config, action_type, cooldown_hours, created_by)
             VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8) RETURNING id`,
            [req.userId, rule.enabled, rule.name, rule.triggerType, JSON.stringify(rule.config), rule.actionType, rule.cooldownHours, req.actualUserId],
        );
        const id = created.rows[0].id as string;
        if (rule.enabled) await castQuietly(req.userId!, id);
        changed(req.userId!);
        return res.status(201).json({ success: true, data: await getRule(req.userId!, id) });
    } catch (error) {
        return failed(res, error, 'rules_create');
    }
});

router.put('/rules/:id', requireParent, async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        if (!UUID.test(id)) return res.status(404).json({ success: false, error: 'Rule not found' });
        const current = await loadRuleWrite(req.userId!, id);
        if (!current) return res.status(404).json({ success: false, error: 'Rule not found' });
        const checked = validateRuleInput(req.body, current);
        if (!checked.ok) return res.status(400).json({ success: false, error: checked.error });
        const { rule } = checked;
        await query(
            `UPDATE spell_rules
             SET enabled = $3, name = $4, trigger_type = $5, config = $6::jsonb, action_type = $7, cooldown_hours = $8, updated_at = now()
             WHERE id = $1 AND user_id = $2`,
            [id, req.userId, rule.enabled, rule.name, rule.triggerType, JSON.stringify(rule.config), rule.actionType, rule.cooldownHours],
        );
        if (!rule.enabled) await endRuleBanners(req.userId!, id);
        else await castQuietly(req.userId!, id);
        changed(req.userId!);
        return res.json({ success: true, data: await getRule(req.userId!, id) });
    } catch (error) {
        return failed(res, error, 'rules_update');
    }
});

router.delete('/rules/:id', requireParent, async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        if (!UUID.test(id)) return res.status(404).json({ success: false, error: 'Rule not found' });
        const deleted = await query('DELETE FROM spell_rules WHERE id = $1 AND user_id = $2 RETURNING id', [id, req.userId]);
        if (deleted.rows.length === 0) return res.status(404).json({ success: false, error: 'Rule not found' });
        changed(req.userId!);
        return res.json({ success: true, data: { id } });
    } catch (error) {
        return failed(res, error, 'rules_delete');
    }
});

router.post('/rules/:id/test', requireParent, async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        if (!UUID.test(id)) return res.status(404).json({ success: false, error: 'Rule not found' });
        const result = await testSpell(req.userId!, id);
        if (!result) return res.status(404).json({ success: false, error: 'Rule not found' });
        return res.json({ success: true, data: result });
    } catch (error) {
        return failed(res, error, 'rules_test');
    }
});

// ─── Banners ───────────────────────────────────────────────────────────────

router.get('/banners', async (req: AuthRequest, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, data: await activeBanners(req.userId!) });
    } catch (error) {
        return failed(res, error, 'banners_list');
    }
});

router.post('/banners/:id/dismiss', async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        if (!UUID.test(id) || !(await dismissBanner(req.userId!, id, req.actualUserId))) {
            return res.status(404).json({ success: false, error: 'Banner not found' });
        }
        return res.json({ success: true, data: { id } });
    } catch (error) {
        return failed(res, error, 'banners_dismiss');
    }
});

// ─── Forecast and Beach Day ────────────────────────────────────────────────

router.get('/forecast', async (req: AuthRequest, res) => {
    try {
        return res.json({ success: true, data: await homeForecast(req.userId!) });
    } catch (error) {
        return failed(res, error, 'forecast');
    }
});

router.get('/beach-day', async (req: AuthRequest, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, data: await beachDayOverview(req.userId!, new Date(), { refresh: req.query.refresh === '1' }) });
    } catch (error) {
        return failed(res, error, 'beach_day');
    }
});

// ─── Favourite Beaches ─────────────────────────────────────────────────────

router.get('/beaches', async (req: AuthRequest, res) => {
    try {
        return res.json({ success: true, data: await loadBeaches(req.userId!) });
    } catch (error) {
        return failed(res, error, 'beaches_list');
    }
});

const SuggestRequestSchema = z.object({
    vibe: z.string().trim().max(300).optional(),
    date: z.string().refine(isDay, { error: 'a day, as YYYY-MM-DD' }).optional(),
    language: z.string().trim().max(10).optional(),
});

router.post('/beaches/suggest', async (req: AuthRequest, res) => {
    try {
        const parsed = SuggestRequestSchema.safeParse(req.body ?? {});
        if (!parsed.success) return res.status(400).json({ success: false, error: `invalid_${String(parsed.error.issues[0]?.path[0] ?? 'payload')}` });
        return res.json({ success: true, data: (await suggestForFamily(req.userId!, parsed.data)).result });
    } catch (error) {
        return failed(res, error, 'beaches_suggest');
    }
});

router.post('/beaches', async (req: AuthRequest, res) => {
    try {
        const checked = validateBeachInput(req.body, null);
        if (!checked.ok) return res.status(400).json({ success: false, error: checked.error });
        const count = await query('SELECT count(*)::int AS n FROM favourite_beaches WHERE user_id = $1', [req.userId]);
        if ((count.rows[0]?.n ?? 0) >= MAX_BEACHES) return res.status(400).json({ success: false, error: 'too_many_beaches' });
        const id = await insertBeach(query, req.userId!, checked.beach, req.actualUserId);
        changed(req.userId!);
        const [beach] = await loadBeaches(req.userId!, id);
        return res.status(201).json({ success: true, data: beach });
    } catch (error) {
        return failed(res, error, 'beaches_create');
    }
});

router.put('/beaches/:id', async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        if (!UUID.test(id)) return res.status(404).json({ success: false, error: 'Beach not found' });
        const [current] = await loadBeaches(req.userId!, id);
        if (!current) return res.status(404).json({ success: false, error: 'Beach not found' });
        const checked = validateBeachInput(req.body, beachWriteOf(current));
        if (!checked.ok) return res.status(400).json({ success: false, error: checked.error });
        const b = checked.beach;
        await query(
            `UPDATE favourite_beaches
             SET name = $3, region = $4, facing_direction = $5, vibe_notes = $6, popularity_tier = $7,
                 epa_site_slug = $8, custom_link = $9, latitude = $10, longitude = $11, updated_at = now()
             WHERE id = $1 AND user_id = $2`,
            [id, req.userId, b.name, b.region, b.facingDirection, b.vibeNotes, b.popularityTier, b.epaSiteSlug, b.customLink, b.latitude, b.longitude],
        );
        changed(req.userId!);
        const [beach] = await loadBeaches(req.userId!, id);
        return res.json({ success: true, data: beach });
    } catch (error) {
        return failed(res, error, 'beaches_update');
    }
});

router.delete('/beaches/:id', async (req: AuthRequest, res) => {
    try {
        const { id } = req.params;
        if (!UUID.test(id)) return res.status(404).json({ success: false, error: 'Beach not found' });
        const deleted = await query('DELETE FROM favourite_beaches WHERE id = $1 AND user_id = $2 RETURNING id', [id, req.userId]);
        if (deleted.rows.length === 0) return res.status(404).json({ success: false, error: 'Beach not found' });
        changed(req.userId!);
        return res.json({ success: true, data: { id } });
    } catch (error) {
        return failed(res, error, 'beaches_delete');
    }
});

export default router;
