import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlightCard } from './FlightCard';
import { FlyoverSky } from './FlyoverSky';
import { FLYOVER_DEFAULT_RADIUS_KM } from '../../lib/flyoverMotion';
import { autoCardDuration, overlayOf } from '../../lib/flightOverlay';
import type { FlightAircraft, FlightsSnapshot } from '../../lib/flights';

/**
 * The Kiosk's flyover overlay, over the whole screen and never in the way:
 *
 * - The sky (FlyoverSky): up to four aircraft within the overlay radius
 *   (8 km by default), drawn as hearth-gold outlines that glide along their
 *   real heading at their real speed, at the size, glow and altitude floor
 *   chosen in Settings, each with an optional flight tag. Tapping an aircraft
 *   or its tag opens its card.
 * - The flyover moment: while an aircraft is inside the alert zone (3 km by
 *   default), a warm hearth-gold veil brightens the wall display.
 * - The card (FlightCard, clear refractive glass, compact / medium / large):
 *   opens by itself when an aircraft enters the alert zone, unless Settings
 *   says "tap only", and stays for a peek (5 s), a chosen time (3 to 60 s,
 *   with a draining hairline), while the aircraft is overhead, or until it is
 *   closed. A tapped card follows the same timing.
 *
 * The layers take no taps themselves (pointer-events: none); only an aircraft,
 * its tag and the card do, so the Kiosk underneath stays usable.
 */

const FADE_MS = 1600;
/** The card's own fade (matches .flight-glass in liquid-glass.css). */
const CARD_FADE_MS = 650;
/** A tapped card of an aircraft that has left stays this long, then closes. */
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

export interface FlightOverlayQuiet {
    /** Inside the household's night quiet hours. */
    active: boolean;
    /** No veil and no automatic card while quiet. */
    pauseFlyover: boolean;
    /** How much the Kiosk is dimmed (0 to 0.9); the aircraft dim with it. */
    dimLevel: number;
}

interface FlightOverlayProps {
    snapshot: FlightsSnapshot | null;
    receivedAt: number;
    quiet?: FlightOverlayQuiet;
}

interface OpenCard {
    aircraft: FlightAircraft;
    automatic: boolean;
    openedAt: number;
    /** When the aircraft stopped being reported; null while it is. */
    goneAt: number | null;
    /** Fading out, then unmounted. */
    closing: boolean;
}

export const FlightOverlay: React.FC<FlightOverlayProps> = ({ snapshot, receivedAt, quiet }) => {
    const aircraft = useMemo(() => snapshot?.aircraft ?? [], [snapshot]);
    const overhead = useMemo(() => aircraft.filter((plane) => plane.inAlertZone), [aircraft]);
    const overlayRadiusKm = snapshot?.settings.overlayRadiusKm ?? FLYOVER_DEFAULT_RADIUS_KM;
    const overlay = useMemo(() => overlayOf(snapshot?.settings.overlay), [snapshot]);
    const paused = Boolean(quiet?.active && quiet.pauseFlyover);
    const active = overhead.length > 0 && !paused;

    const [card, setCard] = useState<OpenCard | null>(null);
    // Aircraft whose card already opened by itself on this pass through the
    // alert zone: they pop up again only after leaving it.
    const announced = useRef(new Set<string>());

    const close = useCallback(() => {
        setCard((current) => (current && !current.closing ? { ...current, closing: true } : current));
    }, []);

    const select = useCallback((plane: FlightAircraft) => {
        setCard((current) => (
            current && !current.closing && current.aircraft.hex === plane.hex && current.goneAt === null
                ? { ...current, closing: true }
                : { aircraft: plane, automatic: false, openedAt: Date.now(), goneAt: null, closing: false }
        ));
    }, []);

    // Each answer keeps the open card live, or notes that its aircraft left.
    useEffect(() => {
        const inZone = new Set(overhead.map((plane) => plane.hex));
        for (const hex of announced.current) if (!inZone.has(hex)) announced.current.delete(hex);
        setCard((current) => {
            if (!current) return current;
            const latest = aircraft.find((plane) => plane.hex === current.aircraft.hex);
            if (latest) return { ...current, aircraft: latest, goneAt: null };
            return current.goneAt === null ? { ...current, goneAt: Date.now() } : current;
        });
    }, [aircraft, overhead]);

    // With no card on screen, an aircraft that has just entered the alert zone
    // opens one by itself (unless Settings says "tap only", or it is quiet).
    const cardOpen = card !== null;
    useEffect(() => {
        if (cardOpen || overlay.cardDisplay === 'tap' || paused) return;
        const arrival = overhead.find((plane) => !announced.current.has(plane.hex));
        if (!arrival) return;
        announced.current.add(arrival.hex);
        setCard({ aircraft: arrival, automatic: true, openedAt: Date.now(), goneAt: null, closing: false });
    }, [overhead, cardOpen, overlay.cardDisplay, paused]);

    // When the card closes by itself: after its peek or chosen time; when its
    // aircraft leaves the zone ("while overhead"); a little after a tapped
    // aircraft has gone ("tap only"); never, until dismissed.
    const openedAt = card?.openedAt ?? null;
    const goneAt = card?.goneAt ?? null;
    const automatic = card?.automatic ?? false;
    const closing = card?.closing ?? false;
    const stillOverhead = card ? overhead.some((plane) => plane.hex === card.aircraft.hex) : false;
    const duration = autoCardDuration(overlay);
    useEffect(() => {
        if (openedAt === null || closing) return undefined;
        const display = overlay.cardDisplay;
        let wait: number | null = null;
        if (duration !== null) wait = openedAt + duration - Date.now();
        else if (display === 'overhead') {
            if (automatic ? !stillOverhead : goneAt !== null) wait = 0;
        } else if (display === 'tap' && goneAt !== null) {
            wait = goneAt + CARD_LINGER_MS - Date.now();
        }
        if (wait === null) return undefined;
        const timer = window.setTimeout(close, Math.max(0, wait));
        return () => window.clearTimeout(timer);
    }, [openedAt, goneAt, automatic, closing, stillOverhead, duration, overlay.cardDisplay, close]);

    // Quiet hours that pause the flyover take an automatic card away.
    useEffect(() => {
        if (paused && automatic) close();
    }, [paused, automatic, close]);

    // Faded out: unmount, and let the next arrival in.
    useEffect(() => {
        if (!closing) return undefined;
        const timer = window.setTimeout(() => setCard((current) => (current?.closing ? null : current)), CARD_FADE_MS);
        return () => window.clearTimeout(timer);
    }, [closing]);

    const cardShown = useShownAfterMount(card !== null && !closing) && !closing;

    // The veil keeps glowing while it fades out.
    const [veilMounted, setVeilMounted] = useState(false);
    useEffect(() => {
        if (active) {
            setVeilMounted(true);
            return undefined;
        }
        const timer = window.setTimeout(() => setVeilMounted(false), FADE_MS + 200);
        return () => window.clearTimeout(timer);
    }, [active]);
    const veilShown = useShownAfterMount(active);

    const others = card ? overhead.filter((plane) => plane.hex !== card.aircraft.hex).length : 0;
    const quietFactor = quiet?.active ? Math.max(0.25, 1 - quiet.dimLevel * 0.7) : 1;

    return (
        <>
            {(active || veilMounted) && <div className="flight-veil" data-shown={veilShown ? 'true' : 'false'} aria-hidden="true" />}
            <FlyoverSky
                aircraft={aircraft}
                receivedAt={receivedAt}
                radiusKm={overlayRadiusKm}
                selectedHex={card && !card.closing ? card.aircraft.hex : null}
                onSelect={select}
                scale={overlay.aircraftScale}
                intensity={overlay.aircraftOpacity * quietFactor}
                minAltitudeFt={overlay.minAltitudeFt}
                showTags={overlay.showCallsign}
            />
            {card && (
                <FlightCard
                    aircraft={card.aircraft}
                    size={overlay.cardSize}
                    shown={cardShown}
                    gone={card.goneAt !== null}
                    others={card.aircraft.inAlertZone ? others : 0}
                    timerMs={overlay.cardDisplay === 'timed' ? duration : null}
                    timerKey={card.openedAt}
                    automatic={card.automatic}
                    onClose={close}
                />
            )}
        </>
    );
};

export default FlightOverlay;
