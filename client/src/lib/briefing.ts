import { useCallback, useEffect, useRef, useState } from 'react';
import type {
    BriefingSky,
    BriefingTestPushResult,
    MorningBriefingResponse,
    MorningBriefingSettings,
    MorningBriefingSettingsUpdate,
} from '@openfamily/shared';
import { api } from './api';
import { useWebSocketUpdates } from '../hooks/useWebSocketUpdates';

export type {
    BriefingBeachDay,
    BriefingBinNight,
    BriefingEvent,
    BriefingPantryItem,
    BriefingRoutineItem,
    BriefingSectionStatus,
    BriefingSky,
    BriefingTask,
    BriefingTestPushError,
    BriefingWeather,
    MorningBriefing,
    MorningBriefingResponse,
    MorningBriefingSettings,
    MorningBriefingSettingsUpdate,
} from '@openfamily/shared';

/**
 * Circe Morning Briefing on the client (server/src/services/briefing): the
 * Kiosk card, the /briefing page a push opens, and the Settings section all
 * read the same briefing and follow its 'briefing' broadcasts.
 */

const BASE = '/api/circe/briefing';

export const fetchBriefing = async (): Promise<MorningBriefingResponse> =>
    (await api.get<{ success: boolean; data: MorningBriefingResponse }>(`${BASE}/today`)).data;

export const saveBriefingSettings = async (update: MorningBriefingSettingsUpdate): Promise<MorningBriefingSettings> =>
    (await api.put<{ success: boolean; data: MorningBriefingSettings }>(`${BASE}/settings`, update)).data;

export const dismissBriefing = async (): Promise<void> => {
    await api.post(`${BASE}/dismiss`, {});
};

export const undismissBriefing = async (): Promise<void> => {
    await api.post(`${BASE}/undismiss`, {});
};

export const sendTestBriefingPush = async (endpoint: string): Promise<BriefingTestPushResult> =>
    (await api.post<{ success: boolean; data: BriefingTestPushResult }>(`${BASE}/test-push`, { endpoint })).data;

/** This device's push subscription endpoint, or null when it has none. */
export const currentPushEndpoint = async (): Promise<string | null> => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
    try {
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.getSubscription();
        return subscription?.endpoint ?? null;
    } catch {
        return null;
    }
};

/** Today's briefing changes when the day's events, to-dos or pantry do. */
const RELATED_REFRESH_MS = 1_500;
/** The weather and the beach day move on their own. */
const REFRESH_MS = 10 * 60_000;

export interface BriefingFeed {
    data: MorningBriefingResponse | null;
    status: 'loading' | 'ready' | 'error';
    reload: () => Promise<void>;
    /** Changes the shown briefing at once (a dismissal, a saved setting) until the next read. */
    patch: (change: (current: MorningBriefingResponse) => MorningBriefingResponse) => void;
}

/** Today's briefing, kept fresh: on its own broadcasts, on the changes it is made from, and every ten minutes. */
export const useMorningBriefing = (options: { enabled?: boolean } = {}): BriefingFeed => {
    const enabled = options.enabled !== false;
    const [data, setData] = useState<MorningBriefingResponse | null>(null);
    const [status, setStatus] = useState<BriefingFeed['status']>('loading');
    const timer = useRef(0);
    const latest = useRef(0);

    const reload = useCallback(async () => {
        const ticket = latest.current + 1;
        latest.current = ticket;
        try {
            const answer = await fetchBriefing();
            if (latest.current !== ticket) return;
            setData(answer);
            setStatus('ready');
        } catch {
            if (latest.current !== ticket) return;
            setStatus((current) => (current === 'ready' ? current : 'error'));
        }
    }, []);

    // Several changes in a row (a receipt applied, a list ticked off) read once.
    const soon = useCallback(() => {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => { void reload(); }, RELATED_REFRESH_MS);
    }, [reload]);

    useEffect(() => {
        if (!enabled) return undefined;
        void reload();
        const id = window.setInterval(() => { void reload(); }, REFRESH_MS);
        const onVisible = () => { if (document.visibilityState === 'visible') void reload(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            window.clearInterval(id);
            window.clearTimeout(timer.current);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [enabled, reload]);

    useWebSocketUpdates('briefing', () => { if (enabled) void reload(); });
    useWebSocketUpdates('appointments', () => { if (enabled) soon(); });
    useWebSocketUpdates('tasks', () => { if (enabled) soon(); });
    useWebSocketUpdates('pantry', () => { if (enabled) soon(); });
    useWebSocketUpdates('household', () => { if (enabled) soon(); });
    useWebSocketUpdates('spells', () => { if (enabled) soon(); });
    useWebSocketUpdates('routines', () => { if (enabled) soon(); });

    const patch = useCallback((change: (current: MorningBriefingResponse) => MorningBriefingResponse) => {
        setData((current) => (current ? change(current) : current));
    }, []);

    return { data, status, reload, patch };
};

/** A WMO-based sky as the Kiosk weather icons read it (code and day). */
export const SKY_CODES: Record<BriefingSky, number> = {
    clear: 0,
    mostly_clear: 1,
    partly_cloudy: 2,
    cloudy: 3,
    fog: 45,
    drizzle: 53,
    rain: 63,
    showers: 81,
    thunderstorm: 95,
    snow: 73,
};

/** "HH:mm" from a wall-clock YYYY-MM-DDTHH:mm, as a Date today for formatTime. */
export const wallClock = (naive: string): Date => {
    const [date, time = '00:00'] = naive.split('T');
    const [year, month, day] = date.split('-').map(Number);
    const [hours, minutes] = time.split(':').map(Number);
    return new Date(year, month - 1, day, hours, minutes);
};
