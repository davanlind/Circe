import type { SmartHomeState, SmartHomeStatus } from '@openfamily/shared';
import { query } from '../../db';
import { broadcast, pushToFamily } from '../../lib/broadcaster';
import { loadHomeAssistantLink } from '../../lib/homeAssistantLink';
import logger from '../../lib/logger';
import { FamilyHub } from './familyHub';

/**
 * A FamilyHub for every family that connected Home Assistant on the
 * Integrations page. They open when the server starts, follow the Integrations
 * page at once (refreshSmartHome), and are checked against the database every
 * few minutes for what changes a link without passing there: a deleted
 * account, an import, another server process.
 */

const CHECK_EVERY_MS = 5 * 60_000;

interface RunningHub {
    hub: FamilyHub;
    /** What it connected with, to notice a new address or token. In memory only. */
    link: string;
}

const hubs = new Map<string, RunningHub>();
let started = false;
let checkTimer: NodeJS.Timeout | undefined;

const NOT_CONFIGURED: SmartHomeStatus = { connection: 'unconfigured', since: null, retryAt: null };

const stopHub = (familyId: string): void => {
    const running = hubs.get(familyId);
    if (!running) return;
    hubs.delete(familyId);
    running.hub.stop();
    pushToFamily(familyId, { type: 'smart-home', event: 'status', status: NOT_CONFIGURED });
};

const loadSelection = async (familyId: string): Promise<string[]> => {
    const result = await query('SELECT entity_id FROM smart_home_entities WHERE user_id = $1', [familyId]);
    return result.rows.map((row: { entity_id: string }) => row.entity_id);
};

const startHub = async (familyId: string, link: string): Promise<void> => {
    const selection = await loadSelection(familyId);
    if (!started) return;
    // Another call may have started it meanwhile: the newest link wins.
    hubs.get(familyId)?.hub.stop();
    const hub = new FamilyHub({
        loadLink: () => loadHomeAssistantLink(familyId),
        push: (message) => pushToFamily(familyId, message),
        resync: () => broadcast(familyId, { type: 'update', entity: 'smart-home', action: 'synced' }),
    });
    hub.select(selection);
    hubs.set(familyId, { hub, link });
    hub.start();
};

/** Brings the running hubs in line with the database: of every family, or of one. */
const reconcile = async (onlyFamily?: string): Promise<void> => {
    const result = await query(
        `SELECT family_id, base_url, encrypted_credentials FROM integrations
         WHERE type = 'homeassistant' AND encrypted_credentials IS NOT NULL
           AND ($1::uuid IS NULL OR family_id = $1::uuid)`,
        [onlyFamily ?? null]
    );
    if (!started) return;
    const wanted = new Map<string, string>(result.rows.map(
        (row: { family_id: string; base_url: string; encrypted_credentials: string }) =>
            [row.family_id, `${row.base_url}\n${row.encrypted_credentials}`]
    ));
    for (const familyId of onlyFamily ? [onlyFamily] : [...hubs.keys()]) {
        if (!wanted.has(familyId)) stopHub(familyId);
    }
    for (const [familyId, link] of wanted) {
        if (hubs.get(familyId)?.link !== link) await startHub(familyId, link);
    }
};

const reconcileQuietly = async (onlyFamily?: string): Promise<void> => {
    try {
        await reconcile(onlyFamily);
    } catch (error) {
        logger.error('smart_home.reconcile_failed', { error: error instanceof Error ? error.message : String(error) });
    }
};

/** Once the database is migrated. Never throws: a house that cannot be reached must not stop the server. */
export const startSmartHome = (): void => {
    if (started) return;
    started = true;
    void reconcileQuietly();
    checkTimer = setInterval(() => void reconcileQuietly(), CHECK_EVERY_MS);
};

export const stopSmartHome = (): void => {
    started = false;
    clearInterval(checkTimer);
    for (const { hub } of hubs.values()) hub.stop();
    hubs.clear();
};

/** After Home Assistant was connected, changed or disconnected, or the family changed owner. */
export const refreshSmartHome = async (familyId: string): Promise<void> => {
    if (started) await reconcileQuietly(familyId);
};

/** After the household chose or removed an entity. */
export const refreshSelection = async (familyId: string): Promise<void> => {
    const running = hubs.get(familyId);
    if (running) running.hub.select(await loadSelection(familyId));
};

export const hubOf = (familyId: string): FamilyHub | null => hubs.get(familyId)?.hub ?? null;

export const statusOf = (familyId: string): SmartHomeStatus => hubOf(familyId)?.status ?? NOT_CONFIGURED;

export const stateOf = (familyId: string, entityId: string): SmartHomeState | null => hubOf(familyId)?.state(entityId) ?? null;
