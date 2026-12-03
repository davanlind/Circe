// Circe Morning Briefing: the daily push. Every minute the server looks for
// the households whose send time has come today, builds their briefing, takes
// the day's push with one atomic UPDATE (settings.claimDailySend) and only
// then sends it. A restart, a second server process or two passes at once can
// never send it twice: whoever does not win the UPDATE sends nothing.
//
// A server that was off at the send time catches up when it comes back, for
// up to two hours: a morning briefing at noon is no use to anyone.

import cron from 'node-cron';
import type { HouseholdUnits, MorningBriefing, MorningBriefingSettings } from '@openfamily/shared';
import logger from '../../lib/logger';
import { deliverPush, type PushDelivery } from '../../lib/pushService';
import { naiveInZone, serverTimeZone } from '../../lib/timeZone';
import { spellTimeZone } from '../castSpell/prompt';
import { aiSummary } from './aiSummary';
import { buildBriefing, type BuildOptions, type BuiltBriefing } from './build';
import { claimDailySend, familiesWithPush, type DueFamilyRow } from './settings';

/** How late a push may still go out after its send time. */
export const CATCH_UP_MINUTES = 120;
/** The daily push waits this long for Gemini's summary, then sends the plain one. */
export const PUSH_AI_WAIT_MS = 15_000;
/** A phone that is off keeps the push waiting at the push service this long. */
export const PUSH_TTL_SECONDS = 3 * 60 * 60;
/** A newer briefing push replaces one still waiting for the phone. */
export const PUSH_TOPIC = 'circe-briefing';
/** Where a tap on the push opens the app. */
export const BRIEFING_URL = '/briefing';

/** Gemini's summary when the household asked for it, waiting at most `waitMs`. */
export const summaryFor = (familyId: string, waitMs: number): NonNullable<BuildOptions['summarise']> =>
    async (briefing: MorningBriefing, units: HouseholdUnits, settings: MorningBriefingSettings) =>
        (settings.aiSummaryEnabled ? aiSummary(familyId, briefing, units, waitMs) : briefing.summary);

const minutesOf = (hhmm: string): number => {
    const [hours, minutes] = hhmm.split(':').map(Number);
    return hours * 60 + minutes;
};

/** Whether the family's push is due now, and on which of its days. */
export const dueNow = (row: Pick<DueFamilyRow, 'timezone' | 'send_time' | 'last_sent_date'>, now: Date): { due: boolean; today: string } => {
    const local = naiveInZone(now, spellTimeZone(row.timezone));
    const today = local.slice(0, 10);
    if (row.last_sent_date && row.last_sent_date >= today) return { due: false, today };
    const late = minutesOf(local.slice(11, 16)) - minutesOf(row.send_time);
    return { due: late >= 0 && late <= CATCH_UP_MINUTES, today };
};

/** The push for a briefing: the title and body it already carries, opening the briefing. */
export const sendBriefingPush = (familyId: string, briefing: MorningBriefing, endpoint?: string): Promise<PushDelivery> =>
    deliverPush(
        familyId,
        { title: briefing.push.title, body: briefing.push.body, url: BRIEFING_URL, tag: `circe-briefing-${briefing.date}` },
        { ttlSeconds: PUSH_TTL_SECONDS, urgency: 'normal', topic: PUSH_TOPIC, ...(endpoint ? { endpoint } : {}) },
    );

export interface PassDeps {
    families: () => Promise<DueFamilyRow[]>;
    build: (familyId: string, now: Date) => Promise<BuiltBriefing>;
    claim: (familyId: string, today: string) => Promise<boolean>;
    send: (familyId: string, briefing: MorningBriefing) => Promise<PushDelivery>;
}

const DEFAULT_DEPS: PassDeps = {
    families: () => familiesWithPush(),
    build: (familyId, now) => buildBriefing(familyId, { now, summarise: summaryFor(familyId, PUSH_AI_WAIT_MS) }),
    claim: (familyId, today) => claimDailySend(familyId, today),
    send: (familyId, briefing) => sendBriefingPush(familyId, briefing),
};

export interface PassResult {
    /** Another pass was still running in this process. */
    skipped: boolean;
    /** Families whose push went out in this pass. */
    sent: string[];
}

let running = false;

/** One pass: every family whose push is due, each on its own (one failing never stops the others). */
export const runBriefingPass = async (now: Date = new Date(), deps: Partial<PassDeps> = {}): Promise<PassResult> => {
    if (running) return { skipped: true, sent: [] };
    running = true;
    const d = { ...DEFAULT_DEPS, ...deps };
    const sent: string[] = [];
    try {
        const families = await d.families();
        for (const row of families) {
            const { due, today } = dueNow(row, now);
            if (!due) continue;
            try {
                const { briefing } = await d.build(row.user_id, now);
                // The day the briefing is for is the day claimed, never another.
                if (briefing.date !== today) continue;
                if (!(await d.claim(row.user_id, today))) continue;
                const delivery = await d.send(row.user_id, briefing);
                if (delivery.configured) sent.push(row.user_id);
                if (!delivery.configured) {
                    logger.warn('briefing.push_not_configured', { hint: 'Set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT in .env' });
                } else {
                    logger.info('briefing.push_sent', {
                        date: today,
                        devices: delivery.targets,
                        delivered: delivery.delivered,
                        failed: delivery.failed,
                        summary: briefing.summary.source,
                    });
                }
            } catch (error) {
                logger.error('briefing.push_failed', { error: error instanceof Error ? error.message : String(error) });
            }
        }
    } catch (error) {
        logger.error('briefing.scheduler_error', { error: error instanceof Error ? error.message : String(error) });
    } finally {
        running = false;
    }
    return { skipped: false, sent };
};

export const startBriefingScheduler = (): void => {
    const timezone = serverTimeZone();
    cron.schedule('* * * * *', () => { void runBriefingPass(); }, { timezone });
    // A first pass soon after start: the catch-up for a server that was off.
    setTimeout(() => { void runBriefingPass(); }, 30_000).unref();
    logger.info('briefing.scheduler_started', { timezone });
};
