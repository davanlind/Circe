import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SmartHomeCommand, SmartHomeEntity, SmartHomePush, SmartHomeSnapshot } from '@openfamily/shared';
import { api } from './api';
import { useWebSocket } from '../contexts/WebSocketContext';
import { useWebSocketUpdates } from '../hooks/useWebSocketUpdates';
import { demoCommand, demoSnapshot, subscribeDemoHouse } from '../demo/smartHome';
import { applyCommand, isOvertaken, settleMs, withPending, type Pending } from './smartHomeState';

// Client side of the Smart Home Hub (server/src/services/smartHome). The server
// holds the connection to Home Assistant; the browser only ever talks to Circe.

const IS_DEMO = Boolean(import.meta.env.VITE_DEMO);
/** Live changes come over the WebSocket; this only covers a network that blocks it. */
const SAFETY_REFRESH_MS = 60_000;

// ── The preview: demo devices on a Circe without Home Assistant ──────────────
// Asked for with a button, plainly labelled, kept until the page is reloaded,
// shared by the Smart Home page and the Kiosk. Nothing leaves the browser.

let previewing = false;
const previewListeners = new Set<() => void>();
const setPreviewing = (next: boolean) => {
    if (previewing === next) return;
    previewing = next;
    previewListeners.forEach((listener) => listener());
};
const subscribePreview = (listener: () => void) => {
    previewListeners.add(listener);
    return () => { previewListeners.delete(listener); };
};

const applyPush = (snapshot: SmartHomeSnapshot, push: SmartHomePush): SmartHomeSnapshot => {
    if (push.event === 'status') return { ...snapshot, status: push.status };
    const entityId = push.event === 'state' ? push.state.entityId : push.entityId;
    const state = push.event === 'state' ? push.state : null;
    return {
        ...snapshot,
        entities: snapshot.entities.map((entity) => (entity.entityId === entityId ? { ...entity, state } : entity)),
    };
};

export interface SmartHomeFeed {
    /** Null until the first answer. */
    status: SmartHomeSnapshot['status'] | null;
    /** In display order, with the state of a command on its way already shown. */
    entities: SmartHomeEntity[];
    /** The server could not be asked. */
    error: boolean;
    /** Demo devices: in the demo build, or after "Show demo devices". */
    demo: boolean;
    /** Only outside the demo build. */
    showPreview: () => void;
    hidePreview: () => void;
    /** Commands can be sent. */
    ready: boolean;
    busy: (entityId: string) => boolean;
    /**
     * Shows the result at once, then follows Home Assistant. On failure the tile
     * goes back to the live state and the promise rejects with the error code.
     */
    send: (command: SmartHomeCommand) => Promise<void>;
    reload: () => Promise<void>;
}

export function useSmartHome(active = true): SmartHomeFeed {
    const { subscribePush } = useWebSocket();
    const preview = useSyncExternalStore(subscribePreview, () => previewing);
    const demo = IS_DEMO || preview;
    const [snapshot, setSnapshot] = useState<SmartHomeSnapshot | null>(null);
    const [error, setError] = useState(false);
    const [pending, setPending] = useState<Readonly<Record<string, Pending>>>({});
    const lastToken = useRef(0);
    const timers = useRef(new Set<number>());

    const latestLoad = useRef(0);
    const reload = useCallback(async () => {
        latestLoad.current += 1;
        const load = latestLoad.current;
        try {
            const next = demo
                ? demoSnapshot()
                : (await api.get<{ success: boolean; data: SmartHomeSnapshot }>('/api/smart-home')).data;
            if (load !== latestLoad.current) return;
            setSnapshot(next);
            setError(false);
        } catch {
            if (load === latestLoad.current) setError(true);
        }
    }, [demo]);

    useEffect(() => {
        if (!active) return undefined;
        setPending({});
        void reload();
        const refresh = () => {
            if (document.visibilityState === 'visible') void reload();
        };
        const timer = window.setInterval(refresh, SAFETY_REFRESH_MS);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
        };
    }, [active, reload]);

    // The chosen devices changed, Home Assistant is back, or Circe's own socket is.
    useWebSocketUpdates('smart-home', () => {
        if (active) void reload();
    });

    useEffect(() => {
        if (!active) return undefined;
        const onPush = (push: SmartHomePush) => {
            setSnapshot((current) => current && applyPush(current, push));
            if (push.event !== 'state') return;
            setPending((current) => {
                const waiting = current[push.state.entityId];
                if (!waiting || !isOvertaken(waiting, push.state)) return current;
                const { [push.state.entityId]: _settled, ...rest } = current;
                return rest;
            });
        };
        return demo ? subscribeDemoHouse(onPush) : subscribePush(onPush);
    }, [active, demo, subscribePush]);

    useEffect(() => {
        const running = timers.current;
        return () => running.forEach((timer) => window.clearTimeout(timer));
    }, []);

    /** Back to the live state, unless a newer command took over the tile. */
    const release = useCallback((entityId: string, token: number) => {
        setPending((current) => {
            if (current[entityId]?.token !== token) return current;
            const { [entityId]: _done, ...rest } = current;
            return rest;
        });
    }, []);

    const entities = useMemo(
        () => (snapshot?.entities ?? []).map((entity) => withPending(entity, pending[entity.entityId])),
        [snapshot, pending]
    );
    const entitiesRef = useRef(entities);
    entitiesRef.current = entities;

    const send = useCallback(async (command: SmartHomeCommand) => {
        const { entityId } = command;
        const shown = entitiesRef.current.find((entity) => entity.entityId === entityId)?.state;
        lastToken.current += 1;
        const token = lastToken.current;
        if (shown) {
            setPending((current) => ({ ...current, [entityId]: { token, command, state: applyCommand(shown, command) } }));
        }
        try {
            if (demo) await demoCommand(command);
            else await api.post('/api/smart-home/command', command);
            const timer = window.setTimeout(() => {
                timers.current.delete(timer);
                release(entityId, token);
            }, settleMs(command));
            timers.current.add(timer);
        } catch (reason) {
            release(entityId, token);
            throw reason;
        }
    }, [demo, release]);

    // Home Assistant was connected meanwhile: the real house takes over.
    useEffect(() => {
        if (!preview) return undefined;
        return subscribePush((push) => {
            if (push.event === 'status' && push.status.connection !== 'unconfigured') setPreviewing(false);
        });
    }, [preview, subscribePush]);

    return {
        status: snapshot?.status ?? null,
        entities,
        error,
        demo,
        showPreview: useCallback(() => setPreviewing(true), []),
        hidePreview: useCallback(() => setPreviewing(false), []),
        ready: snapshot?.status.connection === 'online',
        busy: useCallback((entityId: string) => pending[entityId] !== undefined, [pending]),
        send,
        reload,
    };
}

/** The server's error code of a failed command, as an i18n key of smartHome:errors. */
export const commandErrorKey = (error: unknown): string => {
    const code = error instanceof Error ? error.message : '';
    return ['home_assistant_offline', 'home_assistant_refused', 'home_assistant_timeout', 'not_selected', 'temperature_out_of_range', 'confirmation_required']
        .includes(code) ? code : 'other';
};
