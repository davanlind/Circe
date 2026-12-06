import { WebSocket } from 'ws';
import type { SmartHomePush } from '@openfamily/shared';

export type WsEntity =
    | 'tasks'
    | 'shopping'
    | 'appointments'
    | 'family'
    | 'budget'
    | 'recipes'
    | 'meal-plans'
    | 'planning'
    | 'notifications'
    | 'integrations'
    | 'rewards'
    | 'notes'
    | 'posts'
    | 'pantry'
    // The flight tracker's settings or a test flyover (never sent to webhooks).
    | 'flights'
    // Household units, currency, Kiosk cards and quiet hours (never sent to webhooks).
    | 'household'
    // Circe Spells: rules, banners cast or dismissed, Favourite Beaches (never sent to webhooks).
    | 'spells'
    // Circe Smart Home: the chosen entities changed, or Home Assistant is back (never sent to webhooks).
    | 'smart-home'
    // Circe Morning Briefing: settings changed, dismissed for today, or Gemini's summary is ready (never sent to webhooks).
    | 'briefing'
    // Circe Daily Routines & Bin Night Tracker: check-ins, undo, bins out, and settings (never sent to webhooks).
    | 'routines';

export type WsAction = 'created' | 'updated' | 'deleted' | 'synced';

export interface WsUpdatePayload {
    type: 'update';
    entity: WsEntity;
    action: WsAction;
}

/** WebSocket close code telling the client its session or token ended. */
export const WS_SESSION_REVOKED = 4001;

export interface WsRegistration {
    /** The signed-in account, or the account whose API token opened the socket. */
    userId: string;
    /** The family owner whose data the socket follows (the account itself when standalone). */
    ownerId: string;
    /** Set when an API token opened the socket: revoking the token closes it. */
    apiTokenId?: string;
}

type BroadcastListener = (userId: string, data: WsUpdatePayload) => void;
const listeners = new Set<BroadcastListener>();

/** Lets another part of the server follow what is broadcast (outgoing webhooks). */
export const onBroadcast = (listener: BroadcastListener): void => {
    listeners.add(listener);
};

/** Registered WebSocket connections keyed by userId */
export const clients = new Map<string, Set<WebSocket>>();
/** The same connections keyed by the family owner's id. */
const familyClients = new Map<string, Set<WebSocket>>();
const registrations = new Map<WebSocket, WsRegistration>();

const addTo = (map: Map<string, Set<WebSocket>>, key: string, ws: WebSocket): void => {
    let set = map.get(key);
    if (!set) {
        set = new Set();
        map.set(key, set);
    }
    set.add(ws);
};

const removeFrom = (map: Map<string, Set<WebSocket>>, key: string, ws: WebSocket): void => {
    const set = map.get(key);
    if (!set) return;
    set.delete(ws);
    if (set.size === 0) map.delete(key);
};

/** Registers a signed-in socket. A socket that signs in again is moved, not counted twice. */
export const registerClient = (ws: WebSocket, registration: WsRegistration): void => {
    unregisterClient(ws);
    registrations.set(ws, registration);
    addTo(clients, registration.userId, ws);
    addTo(familyClients, registration.ownerId, ws);
};

export const unregisterClient = (ws: WebSocket): WsRegistration | undefined => {
    const registration = registrations.get(ws);
    if (!registration) return undefined;
    registrations.delete(ws);
    removeFrom(clients, registration.userId, ws);
    removeFrom(familyClients, registration.ownerId, ws);
    return registration;
};

/**
 * Push a real-time update to every connection of a family, given its owner's
 * id (the key every data row carries), or of one account, given its own id
 * (its notifications). An owner's own id is both, and reaches the family.
 */
export const broadcast = (userId: string, data: WsUpdatePayload): void => {
    // Told whether or not an app is connected right now.
    listeners.forEach((listener) => {
        try {
            listener(userId, data);
        } catch {
            // A listener's failure is its own: the apps are still told.
        }
    });

    const sockets = new Set<WebSocket>([...(clients.get(userId) ?? []), ...(familyClients.get(userId) ?? [])]);
    if (sockets.size === 0) return;

    const message = JSON.stringify(data);
    sockets.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(message);
        }
    });
};

/**
 * Pushes a message with its own payload to the family's signed-in apps. Not a
 * change to the family's data, so no webhook hears of it; and not for API
 * tokens, which may not read what is in it either (lib/apiTokens).
 */
export const pushToFamily = (ownerId: string, data: SmartHomePush): void => {
    const sockets = familyClients.get(ownerId);
    if (!sockets) return;
    const message = JSON.stringify(data);
    sockets.forEach((client) => {
        if (client.readyState === WebSocket.OPEN && !registrations.get(client)?.apiTokenId) {
            client.send(message);
        }
    });
};

/** Closes the sockets an API token opened, once the token is revoked. */
export const closeApiTokenSockets = (apiTokenId: string): void => {
    for (const [ws, registration] of registrations) {
        if (registration.apiTokenId === apiTokenId) {
            ws.close(WS_SESSION_REVOKED, 'Token revoked');
        }
    }
};
