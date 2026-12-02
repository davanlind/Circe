import WebSocket from 'ws';
import type { SmartHomeCommandError, SmartHomeConnection } from '@openfamily/shared';
import type { HomeAssistantLink } from '../../lib/homeAssistantFlights';
import logger from '../../lib/logger';
import type { ServiceCall } from './mapper';

/**
 * One lasting connection to Home Assistant's WebSocket API
 * (developers.home-assistant.io/docs/api/websocket).
 *
 *   connect → auth → get_config → subscribe_events(state_changed) → get_states → online
 *
 * Subscribing comes before reading the states, so no change falls between the
 * two. Once online it pings, and when the connection is lost, Home Assistant
 * restarts or stops answering, it starts over from the top: the states and the
 * subscription are always those of the current connection. It knows nothing of
 * the database or of Circe's apps (see familyHub.ts).
 */

export const HANDSHAKE_TIMEOUT_MS = 20_000;
export const PING_EVERY_MS = 30_000;
export const PONG_TIMEOUT_MS = 10_000;
export const CALL_TIMEOUT_MS = 10_000;
export const RETRY_FIRST_MS = 1_000;
export const RETRY_MAX_MS = 60_000;
/** A large home's get_states is a few MB. */
const MAX_MESSAGE_BYTES = 64 * 1024 * 1024;

/** http://host:8123/ → ws://host:8123/api/websocket, https → wss. */
export const haWebSocketUrl = (baseUrl: string): string =>
    `${baseUrl.replace(/\/+$/, '').replace(/^http(s?):/i, (_all, secure: string) => `ws${secure.toLowerCase()}:`)}/api/websocket`;

/**
 * 1 s, 2 s, 4 s... to at most a minute, up to a quarter shorter at random:
 * several families' connections do not all knock at a restarting server at once.
 */
export const retryDelay = (attempt: number, random: () => number = Math.random): number => {
    const full = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** Math.min(attempt, 20));
    return Math.round(full * (0.75 + 0.25 * random()));
};

export class HomeAssistantError extends Error {
    constructor(readonly code: Extract<SmartHomeCommandError, `home_assistant_${string}`>, message: string) {
        super(message);
    }
}

/** The part of a `ws` socket used here, so that tests can stand in for Home Assistant. */
export interface HaSocketLike {
    send(data: string): void;
    terminate(): void;
    on(event: 'message', listener: (data: { toString(): string }) => void): unknown;
    on(event: 'close', listener: () => void): unknown;
    on(event: 'error', listener: (error: Error) => void): unknown;
}

export interface HaSocketOptions {
    /** Read again before every attempt: the address is re-checked, and a new token is picked up. Null: not connected to Home Assistant any more. */
    loadLink: () => Promise<HomeAssistantLink | null>;
    onConnection: (connection: SmartHomeConnection, retryAt: string | null) => void;
    /** Every state, at each new connection, with get_config's answer (null when refused). */
    onStates: (states: unknown[], config: unknown) => void;
    /** One state_changed event; null when the entity is gone. */
    onStateChanged: (entityId: string, state: unknown) => void;
    open?: (url: string) => HaSocketLike;
    random?: () => number;
}

interface HaMessage {
    id?: number;
    type?: string;
    success?: boolean;
    result?: unknown;
    error?: { code?: string; message?: string };
    event?: { event_type?: string; data?: { entity_id?: unknown; new_state?: unknown } };
    message?: string;
}

interface Waiting {
    onResult: (message: HaMessage) => void;
    onLost: () => void;
    timer?: NodeJS.Timeout;
}

const openSocket = (url: string): HaSocketLike => new WebSocket(url, {
    handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
    maxPayload: MAX_MESSAGE_BYTES,
});

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class HomeAssistantSocket {
    private running = false;
    private online = false;
    private ws: HaSocketLike | null = null;
    private attempt = 0;
    /** Told apart from a connect() still waiting for the database when another starts. */
    private generation = 0;
    private nextId = 1;
    private subscriptionId = 0;
    private readonly waiting = new Map<number, Waiting>();
    private handshakeTimer?: NodeJS.Timeout;
    private pingTimer?: NodeJS.Timeout;
    private pongTimer?: NodeJS.Timeout;
    private retryTimer?: NodeJS.Timeout;

    constructor(private readonly options: HaSocketOptions) {}

    start(): void {
        if (this.running) return;
        this.running = true;
        this.attempt = 0;
        this.options.onConnection('connecting', null);
        void this.connect();
    }

    /** For good: no retry, no more callbacks. */
    stop(): void {
        this.running = false;
        this.generation += 1;
        this.letGo();
    }

    /** Not waiting for the next retry, and the way out of a refused token. */
    retryNow(): void {
        if (!this.running || this.ws) return;
        this.attempt = 0;
        this.options.onConnection('connecting', null);
        void this.connect();
    }

    /** Resolves once Home Assistant has run the service; rejects with a HomeAssistantError. */
    callService(call: ServiceCall): Promise<void> {
        return new Promise((resolve, reject) => {
            if (!this.online || !this.ws) {
                reject(new HomeAssistantError('home_assistant_offline', 'Not connected to Home Assistant'));
                return;
            }
            this.request({ type: 'call_service', ...call }, {
                onResult: (message) => {
                    if (message.success) resolve();
                    else reject(new HomeAssistantError('home_assistant_refused', message.error?.message || 'Home Assistant refused'));
                },
                // Sent, but never answered: the device may have moved all the same.
                onLost: () => reject(new HomeAssistantError('home_assistant_timeout', 'Home Assistant did not answer')),
            }, CALL_TIMEOUT_MS);
        });
    }

    // ─── One connection ──────────────────────────────────────────────────────

    private async connect(): Promise<void> {
        clearTimeout(this.retryTimer);
        this.generation += 1;
        const { generation } = this;
        try {
            const link = await this.options.loadLink();
            if (!this.running || generation !== this.generation) return;
            if (!link) {
                this.running = false;
                this.options.onConnection('unconfigured', null);
                return;
            }
            const ws = (this.options.open ?? openSocket)(haWebSocketUrl(link.baseUrl));
            this.ws = ws;
            this.handshakeTimer = setTimeout(() => this.lost(ws, 'handshake timeout'), HANDSHAKE_TIMEOUT_MS);
            ws.on('message', (data) => {
                if (this.ws === ws) this.onMessage(ws, link.token, data.toString());
            });
            ws.on('error', (error) => this.lost(ws, reasonOf(error)));
            ws.on('close', () => this.lost(ws, 'connection closed'));
        } catch (error) {
            if (!this.running || generation !== this.generation) return;
            this.retryLater(reasonOf(error));
        }
    }

    private onMessage(ws: HaSocketLike, token: string, raw: string): void {
        // Whatever it says, Home Assistant is there.
        clearTimeout(this.pongTimer);
        let message: HaMessage;
        try {
            message = JSON.parse(raw) as HaMessage;
        } catch {
            return;
        }

        switch (message?.type) {
            case 'auth_required':
                ws.send(JSON.stringify({ type: 'auth', access_token: token }));
                return;
            case 'auth_ok':
                this.begin(ws);
                return;
            case 'auth_invalid':
                logger.warn('smart_home.auth_failed');
                this.letGo();
                this.options.onConnection('auth_failed', null);
                return;
            case 'pong':
                // It held for a full heartbeat: the next loss starts at 1 s again.
                this.attempt = 0;
                return;
            case 'result': {
                const waiting = this.waiting.get(message.id ?? -1);
                if (!waiting) return;
                this.waiting.delete(message.id!);
                clearTimeout(waiting.timer);
                waiting.onResult(message);
                return;
            }
            case 'event': {
                // Before get_states has answered, its answer already holds the change.
                const entityId = message.event?.data?.entity_id;
                if (!this.online || message.id !== this.subscriptionId || typeof entityId !== 'string') return;
                this.options.onStateChanged(entityId, message.event?.data?.new_state ?? null);
                return;
            }
            default:
        }
    }

    /**
     * Signed in. Each answer is handled as it arrives, not in a promise: `ws`
     * may deliver several messages in one go, and a change right behind
     * get_states must not be undone by it.
     */
    private begin(ws: HaSocketLike): void {
        const onLost = () => undefined;
        const refused = (what: string, message: HaMessage) => this.lost(ws, `${what}: ${message.error?.message ?? 'refused'}`);
        this.request({ type: 'get_config' }, {
            onLost,
            onResult: (configAnswer) => {
                const config = configAnswer.success ? configAnswer.result : null;
                this.subscriptionId = this.request({ type: 'subscribe_events', event_type: 'state_changed' }, {
                    onLost,
                    onResult: (message) => {
                        if (!message.success) refused('subscribe_events', message);
                    },
                });
                this.request({ type: 'get_states' }, {
                    onLost,
                    onResult: (message) => {
                        if (!message.success || !Array.isArray(message.result)) {
                            refused('get_states', message);
                            return;
                        }
                        clearTimeout(this.handshakeTimer);
                        this.online = true;
                        logger.info('smart_home.connected', { entities: message.result.length });
                        this.options.onStates(message.result, config);
                        this.options.onConnection('online', null);
                        this.pingTimer = setInterval(() => this.ping(ws), PING_EVERY_MS);
                    },
                });
            },
        });
    }

    private ping(ws: HaSocketLike): void {
        if (this.ws !== ws) return;
        clearTimeout(this.pongTimer);
        this.pongTimer = setTimeout(() => this.lost(ws, 'no pong'), PONG_TIMEOUT_MS);
        this.sendJson(ws, { id: this.takeId(), type: 'ping' });
    }

    private takeId(): number {
        const id = this.nextId;
        this.nextId += 1;
        return id;
    }

    private request(payload: Record<string, unknown>, waiting: Omit<Waiting, 'timer'>, timeoutMs?: number): number {
        const id = this.takeId();
        this.waiting.set(id, {
            ...waiting,
            timer: timeoutMs === undefined ? undefined : setTimeout(() => {
                this.waiting.delete(id);
                waiting.onLost();
            }, timeoutMs),
        });
        if (this.ws) this.sendJson(this.ws, { id, ...payload });
        return id;
    }

    private sendJson(ws: HaSocketLike, payload: Record<string, unknown>): void {
        try {
            ws.send(JSON.stringify(payload));
        } catch (error) {
            this.lost(ws, reasonOf(error));
        }
    }

    // ─── Losing it ───────────────────────────────────────────────────────────

    /** Called once per connection, however it ends: its later events find another `ws`, or none. */
    private lost(ws: HaSocketLike, reason: string): void {
        if (this.ws !== ws) return;
        this.letGo();
        if (this.running) this.retryLater(reason);
    }

    private retryLater(reason: string): void {
        const delay = retryDelay(this.attempt, this.options.random);
        // Once per outage in the log, not once a minute for a holiday's length.
        if (this.attempt === 0) logger.warn('smart_home.connection_lost', { reason, retryInMs: delay });
        this.attempt += 1;
        this.retryTimer = setTimeout(() => void this.connect(), delay);
        this.options.onConnection('offline', new Date(Date.now() + delay).toISOString());
    }

    private letGo(): void {
        const { ws } = this;
        this.ws = null;
        this.online = false;
        this.subscriptionId = 0;
        this.nextId = 1;
        clearTimeout(this.handshakeTimer);
        clearInterval(this.pingTimer);
        clearTimeout(this.pongTimer);
        clearTimeout(this.retryTimer);
        const waiting = [...this.waiting.values()];
        this.waiting.clear();
        for (const entry of waiting) {
            clearTimeout(entry.timer);
            entry.onLost();
        }
        try {
            ws?.terminate();
        } catch {
            // Already gone.
        }
    }
}
