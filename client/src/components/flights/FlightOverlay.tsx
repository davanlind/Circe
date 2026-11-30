import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlightDetails } from './FlightDetails';
import { FlightCard } from './FlightCard';
import { FlyoverSky } from './FlyoverSky';
import { FLYOVER_DEFAULT_RADIUS_KM } from '../../lib/flyoverMotion';
import type { FlightAircraft, FlightsSnapshot } from '../../lib/flights';

/**
 * The Kiosk's flyover overlay, over the whole screen and never in the way:
 *
 * - The sky (FlyoverSky): up to four aircraft within the overlay radius
 *   (8 km by default), drawn as hearth-gold outlines that glide along their
 *   real heading at their real speed, each with a small flight tag. Tapping an
 *   aircraft or its tag opens its card.
 * - The flyover moment: while an aircraft is inside the alert zone (3 km by
 *   default), a warm hearth-gold veil brightens the wall display and a glass
 *   banner names the closest flight, with a counter if there are more.
 * - The card (FlightCard): the tapped flight in full, live, until it is
 *   closed or the aircraft has been gone a little while. The banner steps
 *   aside while it is open.
 *
 * The layers take no taps themselves (pointer-events: none); only an aircraft,
 * its tag and the card do, so the Kiosk underneath stays usable.
 */

const FADE_MS = 1600;
/** The card of an aircraft that has left stays this long, then closes. */
const CARD_LINGER_MS = 12_000;

/** Shows a just-mounted element on its next frame, so its fade-in plays. */
const useShownAfterMount = (wanted: boolean): boolean => {
    const [shown, setShown] = useState(false);
    useEffect(() => {
        if (!wanted) {
            setShown(false);
            return undefined;
        }
        let second = 0;
        const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setShown(true)); });
        return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
    }, [wanted]);
    return shown;
};

interface FlightOverlayProps {
    snapshot: FlightsSnapshot | null;
    receivedAt: number;
}

interface Selection {
    aircraft: FlightAircraft;
    /** When the aircraft stopped being reported; null while it is. */
    goneAt: number | null;
}

export const FlightOverlay: React.FC<FlightOverlayProps> = ({ snapshot, receivedAt }) => {
    const aircraft = useMemo(() => snapshot?.aircraft ?? [], [snapshot]);
    const overhead = useMemo(() => aircraft.filter((plane) => plane.inAlertZone), [aircraft]);
    const overlayRadiusKm = snapshot?.settings.overlayRadiusKm ?? FLYOVER_DEFAULT_RADIUS_KM;
    const active = overhead.length > 0;

    // The tapped aircraft, kept up to date with every answer.
    const [selected, setSelected] = useState<Selection | null>(null);
    const close = useCallback(() => setSelected(null), []);
    const select = useCallback((plane: FlightAircraft) => {
        setSelected((current) => (current?.aircraft.hex === plane.hex && current.goneAt === null ? null : { aircraft: plane, goneAt: null }));
    }, []);

    useEffect(() => {
        setSelected((current) => {
            if (!current) return current;
            const latest = aircraft.find((plane) => plane.hex === current.aircraft.hex);
            if (latest) return { aircraft: latest, goneAt: null };
            return current.goneAt === null ? { ...current, goneAt: Date.now() } : current;
        });
    }, [aircraft]);

    const goneAt = selected?.goneAt ?? null;
    useEffect(() => {
        if (goneAt === null) return undefined;
        const timer = window.setTimeout(close, Math.max(0, goneAt + CARD_LINGER_MS - Date.now()));
        return () => window.clearTimeout(timer);
    }, [goneAt, close]);

    // The banner keeps its last flight on screen while it fades out.
    const [banner, setBanner] = useState<{ aircraft: FlightAircraft; others: number } | null>(null);
    useEffect(() => {
        if (active) {
            setBanner({ aircraft: overhead[0], others: overhead.length - 1 });
            return undefined;
        }
        const timer = window.setTimeout(() => setBanner(null), FADE_MS + 200);
        return () => window.clearTimeout(timer);
    }, [active, overhead]);
    const bannerShown = useShownAfterMount(active && banner !== null && selected === null);
    const veilShown = useShownAfterMount(active);

    return (
        <>
            {(active || banner) && <div className="flight-veil" data-shown={veilShown ? 'true' : 'false'} aria-hidden="true" />}
            <FlyoverSky
                aircraft={aircraft}
                receivedAt={receivedAt}
                radiusKm={overlayRadiusKm}
                selectedHex={selected?.aircraft.hex ?? null}
                onSelect={select}
            />
            {banner && (
                <div className="flight-banner-wrap" data-shown={bannerShown ? 'true' : 'false'} role="status" aria-live="polite">
                    <div className="flight-banner p-5 sm:p-6">
                        <FlightDetails aircraft={banner.aircraft} others={banner.others} variant="kiosk" />
                    </div>
                </div>
            )}
            {selected && <FlightCard aircraft={selected.aircraft} gone={selected.goneAt !== null} onClose={close} />}
        </>
    );
};

export default FlightOverlay;
