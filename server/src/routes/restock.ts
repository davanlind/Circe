import { Router, type Response } from 'express';
import { query } from '../db';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { broadcast } from '../lib/broadcaster';
import { loadRestockOverview, markLatestPurchase, SNOOZE_DAYS } from '../lib/restock';
import { getFamilyCategories } from './categories';
import logger from '../lib/logger';

// Circe: Smart Restock (lib/restock). What the family usually buys again about
// now, learnt from its own purchases, with one-tap actions.
//
//   GET  /api/pantry/restock-suggestions                    RestockOverview
//   POST /api/pantry/restock-suggestions/add-to-shopping    { key }
//   POST /api/pantry/restock-suggestions/snooze             { key, days? }  (7 by default)
//   POST /api/pantry/restock-suggestions/dismiss            { key }  until the next purchase

const router = Router();
router.use(authMiddleware);

const readKey = (body: unknown): string | null => {
    const key = (body as { key?: unknown } | null)?.key;
    return typeof key === 'string' && key.trim() && key.length <= 120 ? key.trim() : null;
};

const failed = (res: Response, error: unknown, context: string) => {
    logger.error(`restock.${context}_error`, { error: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ success: false, error: 'Internal server error' });
};

router.get('/', async (req: AuthRequest, res) => {
    try {
        return res.json({ success: true, data: await loadRestockOverview(query, req.userId!) });
    } catch (error) {
        return failed(res, error, 'list');
    }
});

// The shopping category a product goes under, from what the receipt said it
// was, among the family's own categories.
const shoppingCategoryFor = (receiptCategory: string | null, categories: readonly string[]): string => {
    const wanted = receiptCategory === 'household' ? 'Menage'
        : receiptCategory === 'personal_care' ? 'Sante'
            : receiptCategory === 'baby' ? 'Bebe'
                : 'Alimentation';
    return categories.includes(wanted) ? wanted : categories.includes('Alimentation') ? 'Alimentation' : categories[0] ?? 'Autre';
};

router.post('/add-to-shopping', async (req: AuthRequest, res) => {
    try {
        const key = readKey(req.body);
        if (!key) return res.status(400).json({ success: false, error: 'key is required' });
        const latest = await query(
            `SELECT display_name, category, quantity, unit FROM pantry_purchase_history
             WHERE user_id = $1 AND normalized_name = $2 AND event = 'purchased'
             ORDER BY occurred_at DESC, created_at DESC LIMIT 1`,
            [req.userId, key],
        );
        const product = latest.rows[0] as { display_name: string; category: string | null; quantity: string | null; unit: string | null } | undefined;
        if (!product) return res.status(404).json({ success: false, error: 'Item not found' });

        const categories = await getFamilyCategories(req.userId!);
        const created = await query(
            `INSERT INTO shopping_items (user_id, name, category, quantity, unit)
             VALUES ($1, $2, $3, $4, $5) RETURNING *`,
            [
                req.userId,
                product.display_name,
                shoppingCategoryFor(product.category, categories.shopping),
                // Weighed produce is bought by the bag again, not by the gram.
                product.unit === 'kg' || product.quantity === null ? 1 : Math.max(1, Math.round(Number(product.quantity))),
                product.unit === 'kg' ? null : product.unit,
            ],
        );
        broadcast(req.userId!, { type: 'update', entity: 'shopping', action: 'created' });
        return res.json({ success: true, data: created.rows[0] });
    } catch (error) {
        return failed(res, error, 'add');
    }
});

router.post('/snooze', async (req: AuthRequest, res) => {
    try {
        const key = readKey(req.body);
        if (!key) return res.status(400).json({ success: false, error: 'key is required' });
        const rawDays = (req.body as { days?: unknown })?.days;
        const days = rawDays === undefined ? SNOOZE_DAYS : Number(rawDays);
        if (!Number.isInteger(days) || days < 1 || days > 60) {
            return res.status(400).json({ success: false, error: 'days is a whole number from 1 to 60' });
        }
        const until = new Date(Date.now() + days * 86_400_000);
        if (!(await markLatestPurchase(query, req.userId!, key, { snoozedUntil: until }))) {
            return res.status(404).json({ success: false, error: 'Item not found' });
        }
        broadcast(req.userId!, { type: 'update', entity: 'pantry', action: 'updated' });
        return res.json({ success: true, data: { key, snoozedUntil: until.toISOString() } });
    } catch (error) {
        return failed(res, error, 'snooze');
    }
});

router.post('/dismiss', async (req: AuthRequest, res) => {
    try {
        const key = readKey(req.body);
        if (!key) return res.status(400).json({ success: false, error: 'key is required' });
        if (!(await markLatestPurchase(query, req.userId!, key, { dismissed: true }))) {
            return res.status(404).json({ success: false, error: 'Item not found' });
        }
        broadcast(req.userId!, { type: 'update', entity: 'pantry', action: 'updated' });
        return res.json({ success: true, data: { key } });
    } catch (error) {
        return failed(res, error, 'dismiss');
    }
});

export default router;
