import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AircraftSilhouette } from './AircraftSilhouette';
import { FlightDetails } from './FlightDetails';
import { positionAge, projectPosition, type FlightAircraft, type FlightsSnapshot } from '../../lib/flights';

/**
 * The Kiosk's flyover moment. While an aircraft is inside the alert zone, a
 * warm hearth-gold veil brightens the wall display, the aircraft's silhouette
 * glides across it along its real track at its real ground speed, and a glass
 * banner names the flight. The closest aircraft leads; others glide fainter
 * and are counted on the banner. Everything fades out when the sky is clear.
 *
 * Only opacity and transform animate, each on its own layer, so the Galaxy Tab
 * A in reduced transparency mode keeps up. Positions come every 10 seconds;
 * between two answers each silhouette is carried forward by dead reckoning in
 * one linear CSS transition, never by a per-frame script.
 */

const FADE_MS = 1600;
/** Each silhouette heads for where its aircraft will be this far ahead, so it never stalls between answers. */
const LEAD_SEC = 14;

const prefersReducedMotion = (): boolean =>
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

const useViewport = () => {
    const [size, setSize] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
    useEffect(() => {
        const onResize = () => setSize({ width: window.innerWidth, height: window.innerHeight });
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    return size;
};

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

interface GliderProps {
    aircraft: FlightAircraft;
    receivedAt: number;
    radiusKm: number;
    leaving: boolean;
    primary: boolean;
}

const SIZE_BY_CATEGORY: Record<FlightAircraft['category'], string> = {
    heavy: 'clamp(7rem, 17vmin, 11rem)',
    narrowbody: 'clamp(5.5rem, 13vmin, 8.5rem)',
    light: 'clamp(3.5rem, 8vmin, 5.5rem)',
    helicopter: 'clamp(4rem, 9.5vmin, 6.5rem)',
};

const Glider: React.FC<GliderProps> = ({ aircraft, receivedAt, radiusKm, leaving, primary }) => {
    const element = useRef<HTMLDivElement>(null);
    const placed = useRef(false);
    const heading = useRef<number | null>(null);
    const viewport = useViewport();
    const shown = useShownAfterMount(!leaving);

    useLayoutEffect(() => {
        const node = element.current;
        if (!node) return;
        // The alert zone fills the shorter side of the screen, centred on home.
        const scale = (Math.min(viewport.width, viewport.height) / 2) / Math.max(radiusKm, 0.1);
        const toScreen = (age: number) => {
            const { east, north } = projectPosition(aircraft, age);
            return { x: viewport.width / 2 + east * scale, y: viewport.height / 2 - north * scale };
        };
        // Turn the short way round: 350° to 10° is 20°, not 340°.
        const track = aircraft.trackDeg ?? heading.current ?? 0;
        if (heading.current === null) heading.current = track;
        else heading.current += ((((track - heading.current) % 360) + 540) % 360) - 180;
        const transformAt = (point: { x: number; y: number }) =>
            `translate3d(${point.x.toFixed(1)}px, ${point.y.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${heading.current!.toFixed(1)}deg)`;

        const age = positionAge(aircraft, receivedAt);
        if (prefersReducedMotion()) {
            node.style.transition = `opacity ${FADE_MS}ms ease`;
            node.style.transform = transformAt(toScreen(age));
            placed.current = true;
            return;
        }
        if (!placed.current) {
            // First sight: place it where it is now, then let it fly.
            node.style.transition = `opacity ${FADE_MS}ms ease`;
            node.style.transform = transformAt(toScreen(age));
            void node.offsetWidth;
            placed.current = true;
        }
        node.style.transition = `transform ${LEAD_SEC}s linear, opacity ${FADE_MS}ms ease`;
        node.style.transform = transformAt(toScreen(age + LEAD_SEC));
    }, [aircraft, receivedAt, radiusKm, viewport]);

    return (
        <div
            ref={element}
            className="flight-glider"
            data-shown={shown && !leaving ? 'true' : 'false'}
            data-secondary={primary ? 'false' : 'true'}
            style={{ width: SIZE_BY_CATEGORY[aircraft.category], height: SIZE_BY_CATEGORY[aircraft.category] }}
        >
            <AircraftSilhouette category={aircraft.category} className="icon-glow h-full w-full" />
        </div>
    );
};

interface GliderEntry { aircraft: FlightAircraft; receivedAt: number; leaving: boolean }

interface FlightOverlayProps {
    snapshot: FlightsSnapshot | null;
    receivedAt: number;
}

export const FlightOverlay: React.FC<FlightOverlayProps> = ({ snapshot, receivedAt }) => {
    const overhead = useMemo(
        () => (snapshot?.aircraft ?? []).filter((aircraft) => aircraft.inAlertZone),
        [snapshot]
    );
    const radiusKm = snapshot?.settings.radiusKm ?? 3;
    const active = overhead.length > 0;

    // Silhouettes: those overhead, plus those fading out after leaving the zone.
    const [gliders, setGliders] = useState<GliderEntry[]>([]);
    useEffect(() => {
        setGliders((previous) => {
            const next: GliderEntry[] = overhead.map((aircraft) => ({ aircraft, receivedAt, leaving: false }));
            for (const old of previous) {
                if (!overhead.some((aircraft) => aircraft.hex === old.aircraft.hex)) {
                    next.push(old.leaving ? old : { ...old, leaving: true });
                }
            }
            return next;
        });
    }, [overhead, receivedAt]);

    useEffect(() => {
        if (!gliders.some((glider) => glider.leaving)) return undefined;
        const timer = window.setTimeout(() => setGliders((previous) => previous.filter((glider) => !glider.leaving)), FADE_MS + 200);
        return () => window.clearTimeout(timer);
    }, [gliders]);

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
    const bannerShown = useShownAfterMount(active && banner !== null);

    if (!active && gliders.length === 0 && banner === null) return null;

    const primaryHex = overhead[0]?.hex;
    return (
        <>
            <div className="flight-veil" data-shown={bannerShown ? 'true' : 'false'} aria-hidden="true" />
            <div className="flight-sky" aria-hidden="true">
                {gliders.map((glider) => (
                    <Glider
                        key={glider.aircraft.hex}
                        aircraft={glider.aircraft}
                        receivedAt={glider.receivedAt}
                        radiusKm={radiusKm}
                        leaving={glider.leaving}
                        primary={glider.aircraft.hex === primaryHex}
                    />
                ))}
            </div>
            {banner && (
                <div className="flight-banner-wrap" data-shown={bannerShown ? 'true' : 'false'} role="status" aria-live="polite">
                    <div className="flight-banner p-5 sm:p-6">
                        <FlightDetails aircraft={banner.aircraft} others={banner.others} variant="kiosk" />
                    </div>
                </div>
            )}
        </>
    );
};

export default FlightOverlay;
