import { Router, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import type {
    SmartHomeCommandError,
    SmartHomeDiscovery,
    SmartHomeDomain,
    SmartHomeEntity,
    SmartHomeSnapshot,
} from '@openfamily/shared';
import { query, withTransaction } from '../db';
import { authMiddleware, requireParent, type AuthRequest } from '../middleware/auth';
import { broadcast } from '../lib/broadcaster';
import logger from '../lib/logger';
import { issuesOf, type ValidationIssue } from '../services/castSpell/schemas';
import { HomeAssistantError } from '../services/smartHome/haSocket';
import { hubOf, refreshSelection, stateOf, statusOf } from '../services/smartHome/hubs';
import { domainOf, isSupported, lacksConfirmation } from '../services/smartHome/mapper';
import { CommandSchema, EntityIdSchema, EntityUpdateSchema, MAX_ENTITIES, OrderSchema } from '../services/smartHome/schemas';

// Circe Smart Home Hub: the Home Assistant devices the household chose
// (services/smartHome holds the live connection).
//
//   GET    /api/smart-home                      snapshot: status, chosen entities, live states
//   POST   /api/smart-home/command              one command to one chosen entity
//   GET    /api/smart-home/discover             every supported entity (parents)
//   PUT    /api/smart-home/entities/:entityId   choose it, or change label, room, pin (parents)
//   DELETE /api/smart-home/entities/:entityId   (parents)
//   PUT    /api/smart-home/order                (parents)
//   POST   /api/smart-home/reconnect            try Home Assistant again now (parents)
//
// Every member may look and use the devices, like the switches on the wall;
// parents decide which ones are there. API tokens may do neither (lib/apiTokens).

const router = Router();
router.use(authMiddleware);

// Dragging a brightness slider is a few commands a second, so this is wide; it
// only stops a runaway page from flooding the house.
const commandLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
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

const refuse = (res: Response, status: number, error: SmartHomeCommandError) =>
    res.status(status).json({ success: false, error });

interface EntityRow {
    entity_id: string;
    label: string | null;
    room: string | null;
    display_order: number;
    pin_to_kiosk: boolean;
}

const loadEntities = async (familyId: string): Promise<SmartHomeEntity[]> => {
    const result = await query(
        `SELECT entity_id, label, room, display_order, pin_to_kiosk FROM smart_home_entities
         WHERE user_id = $1 ORDER BY display_order, created_at, entity_id`,
        [familyId]
    );
    return (result.rows as EntityRow[]).map((row) => ({
        entityId: row.entity_id,
        domain: domainOf(row.entity_id) as SmartHomeDomain,
        label: row.label,
        room: row.room,
        pinToKiosk: row.pin_to_kiosk,
        displayOrder: row.display_order,
        state: stateOf(familyId, row.entity_id),
    }));
};

/** Tells the live hub, then the other screens, and answers with the new list. */
const answerChanged = async (req: AuthRequest, res: Response, action: 'created' | 'updated' | 'deleted') => {
    const familyId = req.userId!;
    await refreshSelection(familyId);
    broadcast(familyId, { type: 'update', entity: 'smart-home', action });
    const snapshot: SmartHomeSnapshot = { status: statusOf(familyId), entities: await loadEntities(familyId) };
    return res.json({ success: true, data: snapshot });
};

router.get('/', async (req: AuthRequest, res) => {
    try {
        const entities = await loadEntities(req.userId!);
        const snapshot: SmartHomeSnapshot = { status: statusOf(req.userId!), entities };
        res.set('Cache-Control', 'no-store');
        return res.json({ success: true, data: snapshot });
    } catch (error) {
        return failed(res, 'smart_home.read_failed', error);
    }
});

router.get('/discover', requireParent, (req: AuthRequest, res) => {
    const discovery: SmartHomeDiscovery = {
        status: statusOf(req.userId!),
        states: hubOf(req.userId!)?.allStates() ?? [],
    };
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, data: discovery });
});

router.put('/entities/:entityId', requireParent, async (req: AuthRequest, res) => {
    try {
        const id = EntityIdSchema.safeParse(req.params.entityId);
        if (!id.success) return invalid(res, issuesOf(id.error));
        const parsed = EntityUpdateSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));
        const { label, room, pinToKiosk } = parsed.data;
        const familyId = req.userId!;

        const outcome = await withTransaction(async (tx) => {
            // One writer at a time per family: the count and the next place hold.
            await tx.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [familyId]);
            const updated = await tx.query(
                `UPDATE smart_home_entities SET
                    label = CASE WHEN $3 THEN $4 ELSE label END,
                    room = CASE WHEN $5 THEN $6 ELSE room END,
                    pin_to_kiosk = COALESCE($7, pin_to_kiosk),
                    updated_at = now()
                 WHERE user_id = $1 AND entity_id = $2 RETURNING id`,
                [familyId, id.data, label !== undefined, label ?? null, room !== undefined, room ?? null, pinToKiosk ?? null]
            );
            if (updated.rows.length > 0) return 'updated' as const;
            const existing = await tx.query(
                'SELECT COUNT(*)::int AS count, COALESCE(MAX(display_order) + 1, 0) AS next FROM smart_home_entities WHERE user_id = $1',
                [familyId]
            );
            if (existing.rows[0].count >= MAX_ENTITIES) return 'full' as const;
            await tx.query(
                `INSERT INTO smart_home_entities (user_id, entity_id, label, room, display_order, pin_to_kiosk, created_by)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [familyId, id.data, label ?? null, room ?? null, existing.rows[0].next, pinToKiosk ?? false, req.actualUserId]
            );
            return 'created' as const;
        });
        if (outcome === 'full') {
            return res.status(400).json({ success: false, error: 'too_many_entities', max: MAX_ENTITIES });
        }
        return await answerChanged(req, res, outcome);
    } catch (error) {
        return failed(res, 'smart_home.entity_save_failed', error);
    }
});

router.delete('/entities/:entityId', requireParent, async (req: AuthRequest, res) => {
    try {
        await query('DELETE FROM smart_home_entities WHERE user_id = $1 AND entity_id = $2', [req.userId, req.params.entityId]);
        return await answerChanged(req, res, 'deleted');
    } catch (error) {
        return failed(res, 'smart_home.entity_delete_failed', error);
    }
});

// The whole list in its new order. An entity added meanwhile on another screen
// is not in it and keeps its number, so it stays on the list.
router.put('/order', requireParent, async (req: AuthRequest, res) => {
    try {
        const parsed = OrderSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));
        await query(
            `UPDATE smart_home_entities AS entity SET display_order = place.number - 1, updated_at = now()
             FROM unnest($2::text[]) WITH ORDINALITY AS place(entity_id, number)
             WHERE entity.user_id = $1 AND entity.entity_id = place.entity_id`,
            [req.userId, parsed.data.entityIds]
        );
        return await answerChanged(req, res, 'updated');
    } catch (error) {
        return failed(res, 'smart_home.order_failed', error);
    }
});

router.post('/reconnect', requireParent, (req: AuthRequest, res) => {
    hubOf(req.userId!)?.retryNow();
    return res.json({ success: true, data: { status: statusOf(req.userId!) } });
});

router.post('/command', commandLimiter, async (req: AuthRequest, res) => {
    try {
        const parsed = CommandSchema.safeParse(req.body ?? {});
        if (!parsed.success) return invalid(res, issuesOf(parsed.error));
        const command = parsed.data;
        if (!isSupported(command)) return refuse(res, 400, 'unsupported_action');
        // Before anything else is looked up: a door never moves on a stray tap.
        if (lacksConfirmation(command)) return refuse(res, 428, 'confirmation_required');

        const familyId = req.userId!;
        // Only what the household put in Circe, whatever else the token could reach.
        const chosen = await query(
            'SELECT 1 FROM smart_home_entities WHERE user_id = $1 AND entity_id = $2',
            [familyId, command.entityId]
        );
        if (chosen.rows.length === 0) return refuse(res, 404, 'not_selected');

        const hub = hubOf(familyId);
        if (!hub) return refuse(res, 503, 'home_assistant_offline');
        if (command.action === 'set_temperature') {
            const climate = hub.state(command.entityId)?.climate;
            if (climate && (command.temperature < climate.min || command.temperature > climate.max)) {
                return refuse(res, 400, 'temperature_out_of_range');
            }
        }

        await hub.send(command);
        // A door that moved is worth a line; a light is not.
        if (command.action === 'lock' || command.action === 'unlock') {
            logger.info('smart_home.lock_command', { action: command.action, entity: command.entityId, userId: req.actualUserId });
        }
        return res.json({ success: true });
    } catch (error) {
        if (error instanceof HomeAssistantError) {
            logger.warn('smart_home.command_failed', { code: error.code, reason: error.message });
            const status = { home_assistant_offline: 503, home_assistant_refused: 502, home_assistant_timeout: 504 }[error.code];
            return refuse(res, status, error.code);
        }
        return failed(res, 'smart_home.command_error', error);
    }
});

export default router;
