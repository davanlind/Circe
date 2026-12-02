import { query } from '../db';
import { decryptCredentials } from '../utils/crypto';
import { assertSafeIntegrationUrl } from '../utils/urlGuard';
import type { HomeAssistantLink } from './homeAssistantFlights';

/**
 * The family's Home Assistant, as the Integrations page saved it: its address
 * and its long-lived token, for the server only. Null when it is not
 * connected; throws when it is but cannot be used (an address the guard
 * refuses, credentials that no longer decrypt, no database). The address is
 * checked at every use, like the other integrations do: DNS answers change.
 */
export const loadHomeAssistantLink = async (familyId: string): Promise<HomeAssistantLink | null> => {
    const result = await query(
        `SELECT base_url, encrypted_credentials FROM integrations
         WHERE family_id = $1 AND type = 'homeassistant'`,
        [familyId]
    );
    const row = result.rows[0] as { base_url: string | null; encrypted_credentials: string | null } | undefined;
    if (!row?.base_url || !row.encrypted_credentials) return null;
    const token = decryptCredentials(row.encrypted_credentials).token;
    if (!token) return null;
    const baseUrl = row.base_url.trim().replace(/\/+$/, '');
    await assertSafeIntegrationUrl(baseUrl);
    return { baseUrl, token };
};
