import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

/**
 * A tapped push notification (sw.js 'notificationclick') asks an open window
 * to go to the notification's page. Moving in-app keeps the window as it is
 * (no reload, so a half-typed form survives); the reply on the message's port
 * tells the service worker it need not load the page itself.
 */
export const useNotificationNavigation = (): void => {
    const navigate = useNavigate();

    useEffect(() => {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return undefined;
        const onMessage = (event: MessageEvent) => {
            const message = event.data as { type?: unknown; url?: unknown } | null;
            if (!message || message.type !== 'circe:navigate' || typeof message.url !== 'string') return;
            let target: URL;
            try {
                target = new URL(message.url, window.location.origin);
            } catch {
                return;
            }
            // Only this app's own pages.
            if (target.origin !== window.location.origin) return;
            navigate(`${target.pathname}${target.search}${target.hash}`);
            event.ports[0]?.postMessage('ok');
        };
        navigator.serviceWorker.addEventListener('message', onMessage);
        return () => navigator.serviceWorker.removeEventListener('message', onMessage);
    }, [navigate]);
};
