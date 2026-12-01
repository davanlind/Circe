import express, { Router, type Response as ExpressResponse } from 'express';
import rateLimit from 'express-rate-limit';
import type { ReceiptScanResponse, ReceiptShoppingMatch } from '@openfamily/shared';
import { query, withTransaction } from '../db';
import { authMiddleware, AuthRequest, isParentAccount } from '../middleware/auth';
import { broadcast } from '../lib/broadcaster';
import { parseHouseholdPreferences } from '../lib/householdPreferences';
import { matchItems } from '../lib/itemNames';
import { dayInZone, familyTimeZone, instantInZone } from '../lib/timeZone';
import logger from '../lib/logger';
import { AiError } from '../services/ai';
import { resolveReceiptAi, sniffReceiptFile } from '../services/ai/receipt';
import { CommitConflictError, commitStagedReceipt, parseCommitRequest } from '../services/receiptScanner/commit';
import { attachPantryMatches, type PantryRowLite } from '../services/receiptScanner/pantryMatch';
import { MAX_SCANNER_BYTES, scanReceiptWithGemini } from '../services/receiptScanner/read';
import { reconcileReceipt } from '../services/receiptScanner/reconcile';
import { getFamilyCategories } from './categories';

// Circe Receipt Scanner (Pantry & Budget Stager).
//
//   POST /api/pantry/receipt-scanner/parse   multipart, field "receipt": a
//        photo (JPEG, PNG, WebP, HEIC) or PDF. Gemini reads it into a staged
//        receipt (ReceiptScanResponse); nothing is written.
//   POST /api/pantry/receipt-scanner/commit  JSON ReceiptCommitRequest: the
//        rows the family approved, in one transaction (ReceiptCommitResult),
//        or 409 commit_conflict with every row that cannot be applied, and
//        nothing saved.
//
// This supersedes /api/pantry/receipts/scan|apply (routes/pantryReceipts),
// which stays for phones still running the previous app version.

const router = Router();
router.use(authMiddleware);

// Reading a receipt asks Gemini: limited like the app's other outbound calls.
const parseLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, error: 'Too many requests. Please try again later.' },
});

class Refused extends Error {
    constructor(message: string, readonly status = 400) {
        super(message);
    }
}

// The file is buffered only here, after the sign-in check above, and never
// stored: it goes to Gemini and is dropped with the request.
const multipartBody = express.raw({ type: 'multipart/form-data', limit: MAX_SCANNER_BYTES + 64 * 1024 });

/** The uploaded file of a multipart request, parsed with the runtime's own FormData. */
const uploadedFile = async (req: AuthRequest): Promise<Buffer> => {
    const contentType = String(req.headers['content-type'] ?? '');
    if (!contentType.startsWith('multipart/form-data') || !Buffer.isBuffer(req.body) || req.body.length === 0) {
        throw new Refused('send the receipt as multipart/form-data, in a field named "receipt"');
    }
    let form: FormData;
    try {
        form = await new Response(req.body, { headers: { 'content-type': contentType } }).formData();
    } catch {
        throw new Refused('the upload could not be read');
    }
    const file = form.get('receipt') ?? form.get('file');
    if (!file || typeof file === 'string') {
        throw new Refused('send the receipt as multipart/form-data, in a field named "receipt"');
    }
    const data = Buffer.from(await file.arrayBuffer());
    if (data.length === 0) throw new Refused('the receipt file is empty');
    if (data.length > MAX_SCANNER_BYTES) throw new Refused('receipt_too_large', 413);
    return data;
};

/** The family's budget category groceries most likely go under. */
export const groceryCategory = (categories: readonly string[]): string =>
    categories.find((category) => /^(alimentation|groceries|grocery|food|courses)$/i.test(category.trim()))
    ?? categories.find((category) => /grocer|food|aliment|course|supermarket/i.test(category))
    ?? categories[0]
    ?? 'Alimentation';

const sendError = (res: ExpressResponse, error: unknown, context: string) => {
    if (error instanceof Refused) return res.status(error.status).json({ success: false, error: error.message });
    if (error instanceof AiError) {
        logger.warn('receipt_scanner.ai_failed', { context, code: error.code, reason: error.message });
        return res.status(502).json({ success: false, error: error.code, message: error.message });
    }
    logger.error(`receipt_scanner.${context}_error`, { error: error instanceof Error ? error.message : String(error) });
    return res.status(500).json({ success: false, error: 'Internal server error' });
};

const householdCurrency = async (familyId: string): Promise<string> => {
    const result = await query('SELECT household_prefs FROM users WHERE id = $1', [familyId]);
    return parseHouseholdPreferences(result.rows[0]?.household_prefs).units.currency;
};

router.post('/parse', parseLimiter, multipartBody, async (req: AuthRequest, res) => {
    const startedAt = Date.now();
    try {
        const data = await uploadedFile(req);
        const mimeType = sniffReceiptFile(data);
        if (!mimeType) throw new Refused('unsupported_file', 415);

        const ai = await resolveReceiptAi(req.userId!);
        if (!ai) return res.status(400).json({ success: false, error: 'RECEIPT_AI_NOT_CONFIGURED' });

        const [zone, currency] = await Promise.all([familyTimeZone(req.userId!), householdCurrency(req.userId!)]);
        const today = dayInZone(new Date(), zone);
        const { receipt, warnings } = await scanReceiptWithGemini(ai, { mimeType, data }, { today, currency });
        if (receipt.items.length === 0) {
            // Not a receipt, or nothing legible on it.
            return res.status(422).json({ success: false, error: 'no_items' });
        }

        const [pantry, shopping, categories] = await Promise.all([
            query('SELECT id, name, quantity, unit, location, expires_on::text AS expires_on FROM pantry_items WHERE user_id = $1', [req.userId]),
            query('SELECT id, name FROM shopping_items WHERE user_id = $1 AND is_checked = false', [req.userId]),
            getFamilyCategories(req.userId!),
        ]);
        const items = attachPantryMatches(receipt.items, pantry.rows as PantryRowLite[]);
        const shoppingMatches: ReceiptShoppingMatch[] = matchItems(
            items.filter((item) => item.isPantryItem || item.category !== 'other'),
            shopping.rows as Array<{ id: string; name: string }>,
            (item) => [item.normalizedName, item.rawName],
            (row) => row.name,
        ).map(({ candidate, target, score }) => ({
            shoppingItemId: target.id,
            shoppingItemName: target.name,
            lineId: candidate.id,
            lineName: candidate.normalizedName,
            score,
        }));

        const result: ReceiptScanResponse = {
            receipt: { ...receipt, items },
            reconciliation: reconcileReceipt(items, receipt.total),
            shoppingMatches,
            suggestedExpenseCategory: groceryCategory(categories.budget),
            warnings,
            model: ai.settings.model,
        };
        logger.info('receipt_scanner.parsed', {
            items: items.length,
            lowConfidence: items.filter((item) => item.confidence === 'low').length,
            reconciliation: result.reconciliation.status,
            warnings,
            keySource: ai.keySource,
            model: ai.settings.model,
            durationMs: Date.now() - startedAt,
        });
        return res.json({ success: true, data: result });
    } catch (error) {
        return sendError(res, error, 'parse');
    }
});

router.post('/commit', async (req: AuthRequest, res) => {
    try {
        const parsed = parseCommitRequest(req.body);
        if (!parsed.ok) {
            return res.status(400).json({
                success: false,
                error: 'invalid_request',
                message: parsed.issues.map((issue) => (issue.path ? `${issue.path}: ${issue.message}` : issue.message)).join('; '),
                issues: parsed.issues,
            });
        }
        const request = parsed.request;
        // The Budget is for parents only, as on its page.
        if (request.expense && !(await isParentAccount(req.actualUserId))) {
            return res.status(403).json({ success: false, error: 'parents_only' });
        }

        const zone = await familyTimeZone(req.userId!);
        const familyId = req.userId!;
        const result = await withTransaction((tx) => commitStagedReceipt(
            tx,
            request,
            { familyId, actorId: req.actualUserId, occurredAt: instantInZone(`${request.purchaseDate}T12:00:00`, zone) },
            (entity, action) => broadcast(familyId, { type: 'update', entity, action }),
        ));

        logger.info('receipt_scanner.committed', { ...result, items: result.items.length, expenseId: Boolean(result.expenseId) });
        return res.json({ success: true, data: result });
    } catch (error) {
        if (error instanceof CommitConflictError) {
            logger.info('receipt_scanner.commit_conflict', { conflicts: error.conflicts.length });
            return res.status(409).json({
                success: false,
                error: 'commit_conflict',
                message: 'Some rows could not be applied; nothing was saved.',
                conflicts: error.conflicts,
            });
        }
        return sendError(res, error, 'commit');
    }
});

export default router;
