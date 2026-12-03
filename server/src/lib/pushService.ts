import webpush from 'web-push';
import { query } from '../db';
import logger from './logger';

const vapidPublicKey = process.env.VAPID_PUBLIC_KEY ?? '';
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY ?? '';
const vapidSubject = process.env.VAPID_SUBJECT ?? 'mailto:admin@openfamily.local';

if (vapidPublicKey && vapidPrivateKey) {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
} else {
    logger.warn('push.vapid_not_configured', {
        hint: 'Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT in .env',
    });
}

export { vapidPublicKey };

const PUSH_TIMEOUT_MS = 20_000;

/** Whether this server can send Web Push at all (VAPID keys set). */
export const isPushConfigured = (): boolean => Boolean(vapidPublicKey && vapidPrivateKey);

export interface PushPayload {
    title: string;
    body: string;
    url?: string;
    tag?: string;
}

/**
 * Circe: how a push travels. `ttlSeconds` is how long the push service keeps
 * it for a phone that is off (a morning briefing is stale by the afternoon);
 * `topic` lets a newer push with the same topic replace one still waiting;
 * `endpoint` sends to that one device only (a test from Settings).
 */
export interface PushOptions {
    ttlSeconds?: number;
    urgency?: 'very-low' | 'low' | 'normal' | 'high';
    /** At most 32 characters of the URL-safe base64 alphabet. */
    topic?: string;
    endpoint?: string;
}

export interface PushDelivery {
    /** False: no VAPID keys, nothing was attempted. */
    configured: boolean;
    /** Subscriptions the push was meant for. */
    targets: number;
    delivered: number;
    failed: number;
    /** Expired subscriptions removed on the way. */
    removed: number;
}

/** Sends a push to the subscriptions stored under a user (the family owner holds the family's), and says how it went. */
export async function deliverPush(userId: string, payload: PushPayload, options: PushOptions = {}): Promise<PushDelivery> {
    if (!isPushConfigured()) return { configured: false, targets: 0, delivered: 0, failed: 0, removed: 0 };

    const { rows } = options.endpoint
        ? await query('SELECT endpoint, keys FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2', [userId, options.endpoint])
        : await query('SELECT endpoint, keys FROM push_subscriptions WHERE user_id = $1', [userId]);
    const subs = rows as Array<{ endpoint: string; keys: { auth: string; p256dh: string } }>;
    const result: PushDelivery = { configured: true, targets: subs.length, delivered: 0, failed: 0, removed: 0 };
    if (subs.length === 0) return result;

    const payloadStr = JSON.stringify(payload);
    const sendOptions: webpush.RequestOptions = {
        // A push service that never answers must not hold a scheduler pass.
        timeout: PUSH_TIMEOUT_MS,
        ...(options.ttlSeconds !== undefined ? { TTL: options.ttlSeconds } : {}),
        ...(options.urgency ? { urgency: options.urgency } : {}),
        ...(options.topic ? { topic: options.topic } : {}),
    };

    await Promise.allSettled(
        subs.map(async (sub) => {
            try {
                await webpush.sendNotification(
                    { endpoint: sub.endpoint, keys: { auth: sub.keys.auth, p256dh: sub.keys.p256dh } },
                    payloadStr,
                    sendOptions
                );
                result.delivered += 1;
            } catch (err: unknown) {
                result.failed += 1;
                const status = (err as { statusCode?: number }).statusCode;
                if (status === 410 || status === 404) {
                    // Subscription expired or invalid — remove it
                    await query('DELETE FROM push_subscriptions WHERE endpoint = $1', [sub.endpoint]);
                    result.removed += 1;
                    logger.info('push.subscription_removed', { endpoint: sub.endpoint.slice(0, 40) });
                } else {
                    logger.warn('push.send_failed', {
                        error: err instanceof Error ? err.message : String(err),
                    });
                }
            }
        })
    );
    return result;
}

export async function sendPushToUser(userId: string, payload: PushPayload): Promise<void> {
    await deliverPush(userId, payload);
}
