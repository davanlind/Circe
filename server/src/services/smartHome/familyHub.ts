import type {
    SmartHomeCommand,
    SmartHomeConnection,
    SmartHomePush,
    SmartHomeState,
    SmartHomeStatus,
} from '@openfamily/shared';
import { HomeAssistantSocket, type HaSocketOptions } from './haSocket';
import { mapState, serviceCallFor, temperatureUnitOf, type TemperatureUnit } from './mapper';

interface FamilyHubOptions extends Pick<HaSocketOptions, 'loadLink' | 'open' | 'random'> {
    /** To the family's connected apps: a chosen entity changed, or the connection did. */
    push: (message: SmartHomePush) => void;
    /** Every state was read again: the apps should fetch the snapshot. */
    resync: () => void;
}

/**
 * One family's house: the connection to its Home Assistant and every state
 * Circe shows, in memory. Changes to the entities the household chose are
 * pushed as they happen; the rest only feed the picker in Settings. When the
 * connection drops, the last states stay, and the status says they are old.
 */
export class FamilyHub {
    private readonly socket: HomeAssistantSocket;
    private states = new Map<string, SmartHomeState>();
    private selected: ReadonlySet<string> = new Set();
    private unit: TemperatureUnit = 'celsius';
    private current: SmartHomeStatus = { connection: 'connecting', since: new Date().toISOString(), retryAt: null };

    constructor(private readonly options: FamilyHubOptions) {
        this.socket = new HomeAssistantSocket({
            loadLink: options.loadLink,
            open: options.open,
            random: options.random,
            onConnection: (connection, retryAt) => this.onConnection(connection, retryAt),
            onStates: (states, config) => this.onStates(states, config),
            onStateChanged: (entityId, state) => this.onStateChanged(entityId, state),
        });
    }

    start(): void {
        this.socket.start();
    }

    stop(): void {
        this.socket.stop();
    }

    retryNow(): void {
        this.socket.retryNow();
    }

    get status(): SmartHomeStatus {
        return this.current;
    }

    /** Which entities the household chose: the only ones pushed. */
    select(entityIds: Iterable<string>): void {
        this.selected = new Set(entityIds);
    }

    state(entityId: string): SmartHomeState | null {
        return this.states.get(entityId) ?? null;
    }

    allStates(): SmartHomeState[] {
        return [...this.states.values()].sort((a, b) => a.name.localeCompare(b.name) || a.entityId.localeCompare(b.entityId));
    }

    /** Throws what serviceCallFor and the socket throw; a lock never leaves here unconfirmed. */
    async send(command: SmartHomeCommand): Promise<void> {
        await this.socket.callService(serviceCallFor(command));
    }

    private onConnection(connection: SmartHomeConnection, retryAt: string | null): void {
        this.current = {
            connection,
            // "Offline since", not "since the last attempt".
            since: connection === this.current.connection ? this.current.since : new Date().toISOString(),
            retryAt,
        };
        this.options.push({ type: 'smart-home', event: 'status', status: this.current });
    }

    private onStates(raw: unknown[], config: unknown): void {
        this.unit = temperatureUnitOf(config);
        const states = new Map<string, SmartHomeState>();
        for (const entry of raw) {
            const state = mapState(entry, this.unit);
            if (state) states.set(state.entityId, state);
        }
        this.states = states;
        this.options.resync();
    }

    private onStateChanged(entityId: string, raw: unknown): void {
        if (raw === null) {
            if (this.states.delete(entityId) && this.selected.has(entityId)) {
                this.options.push({ type: 'smart-home', event: 'removed', entityId });
            }
            return;
        }
        const state = mapState(raw, this.unit);
        if (!state) return;
        const before = this.states.get(state.entityId);
        this.states.set(state.entityId, state);
        // An attribute Circe does not show (a power reading, a colour) is no news.
        if (!this.selected.has(state.entityId) || JSON.stringify(before) === JSON.stringify(state)) return;
        this.options.push({ type: 'smart-home', event: 'state', state });
    }
}
