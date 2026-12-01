import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FlightAircraft } from '../../lib/flights';
import {
    advanceHeading,
    FLYOVER_MIN_ALTITUDE_FT,
    flyoverLabel,
    opacityAt,
    pixelsPerKm,
    positionAt,
    selectFlyoverAircraft,
    startTrack,
    trackFinished,
    updateTrack,
    type FlyoverTrack,
} from '../../lib/flyoverMotion';
import { AircraftOutline, FlyoverContrail, hasContrail, outlineKind, type OutlineKind } from './AircraftOutline';

/**
 * The aircraft layer of the flyover overlay: up to four aircraft around home
 * (the closest, airborne above 500 ft, inside the overlay radius), drawn as
 * hearth-gold outlines on a full-screen layer, home at the centre and north up.
 * Each one turns to its live heading, carries a small flight tag, and glides
 * continuously: a requestAnimationFrame loop dead-reckons it between answers
 * and melts away the gap when a new answer arrives (lib/flyoverMotion).
 *
 * The layer itself never takes a tap (pointer-events: none): only an aircraft
 * and its tag do, so the Kiosk underneath stays usable. React renders when the
 * set of aircraft changes; the frames only write transforms and opacity to the
 * aircraft's own elements, so the Galaxy Tab A keeps up (and in reduced
 * transparency mode the loop draws at about 30 frames a second).
 */

/**
 * Each outline's size at scale 1 (Dave's 2026-12-01 size); Settings multiplies
 * it by the aircraft size slider (0.5 to 4) through --flyover-scale.
 */
export const FLYOVER_SIZE: Record<OutlineKind, string> = {
    heavy: 'clamp(9.75rem, 22.5vmin, 14.25rem)',
    jet: 'clamp(8.25rem, 18vmin, 12rem)',
    prop: 'clamp(6.75rem, 14.4vmin, 9.75rem)',
    helicopter: 'clamp(7.5rem, 16.2vmin, 10.8rem)',
    unknown: 'clamp(6rem, 13.2vmin, 9rem)',
};

export const flyoverSize = (kind: OutlineKind): string => `calc(${FLYOVER_SIZE[kind]} * var(--flyover-scale, 1))`;

interface Nodes {
    craft: HTMLDivElement | null;
    rotor: HTMLDivElement | null;
}

interface Entry {
    key: string;
    aircraft: FlightAircraft;
    leaving: boolean;
}

const entriesOf = (tracks: Map<string, FlyoverTrack>): Entry[] =>
    Array.from(tracks.values(), (track) => ({ key: track.key, aircraft: track.aircraft, leaving: track.leftAt !== null }));

const reducedTransparency = (): boolean =>
    document.documentElement.dataset.transparency === 'reduced'
    || window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches === true;

export interface FlyoverSkyProps {
    /** Every aircraft of the latest answer (the overlay picks its four). */
    aircraft: readonly FlightAircraft[];
    /** This device's clock when that answer arrived. */
    receivedAt: number;
    radiusKm: number;
    selectedHex: string | null;
    onSelect: (aircraft: FlightAircraft) => void;
    /** Outline size multiplier (Settings, 0.5 to 4). */
    scale?: number;
    /** Outline opacity and glow (Settings, 0.2 to 1), times any quiet-hours dimming. */
    intensity?: number;
    /** Aircraft below this altitude are not drawn (Settings, default 500 ft). */
    minAltitudeFt?: number;
    /** The flight-number pill beside each aircraft. */
    showTags?: boolean;
}

export const FlyoverSky: React.FC<FlyoverSkyProps> = ({
    aircraft, receivedAt, radiusKm, selectedHex, onSelect,
    scale = 1, intensity = 1, minAltitudeFt = FLYOVER_MIN_ALTITUDE_FT, showTags = true,
}) => {
    const { t } = useTranslation('flights');
    const tracks = useRef(new Map<string, FlyoverTrack>());
    const nodes = useRef(new Map<string, Nodes>());
    const viewport = useRef({ width: window.innerWidth, height: window.innerHeight });
    const radius = useRef(radiusKm);
    const brightness = useRef(intensity);
    const frame = useRef(0);
    const lastDrawAt = useRef(0);
    const [entries, setEntries] = useState<Entry[]>([]);

    radius.current = radiusKm;
    brightness.current = intensity;

    const draw = useCallback(() => {
        frame.current = 0;
        const now = Date.now();
        const minGap = reducedTransparency() ? 32 : 0;
        if (now - lastDrawAt.current >= minGap) {
            lastDrawAt.current = now;
            const { width, height } = viewport.current;
            const scale = pixelsPerKm(width, height, radius.current);
            let finished = false;
            for (const track of tracks.current.values()) {
                if (trackFinished(track, now)) {
                    tracks.current.delete(track.key);
                    finished = true;
                    continue;
                }
                const { east, north } = positionAt(track, now);
                const heading = advanceHeading(track, now);
                const opacity = opacityAt(track, now, Math.hypot(east, north), radius.current) * brightness.current;
                const node = nodes.current.get(track.key);
                if (!node?.craft || !node.rotor) continue;
                const x = width / 2 + east * scale;
                const y = height / 2 - north * scale;
                node.craft.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
                node.craft.style.opacity = opacity.toFixed(3);
                // An aircraft that has faded away cannot be tapped.
                node.craft.style.visibility = opacity < 0.02 ? 'hidden' : 'visible';
                node.rotor.style.transform = `rotate(${heading.toFixed(1)}deg)`;
            }
            if (finished) setEntries(entriesOf(tracks.current));
        }
        if (tracks.current.size > 0) frame.current = requestAnimationFrame(draw);
    }, []);

    const run = useCallback(() => {
        if (!frame.current && tracks.current.size > 0) frame.current = requestAnimationFrame(draw);
    }, [draw]);

    // A new answer: start, update or let go of each aircraft.
    useEffect(() => {
        const now = Date.now();
        const chosen = selectFlyoverAircraft(aircraft, radiusKm, undefined, minAltitudeFt);
        const chosenKeys = new Set(chosen.map((plane) => plane.hex));
        const reported = new Map(aircraft.map((plane) => [plane.hex, plane]));
        for (const plane of chosen) {
            const track = tracks.current.get(plane.hex);
            if (!track) tracks.current.set(plane.hex, startTrack(plane, receivedAt, now));
            else {
                updateTrack(track, plane, receivedAt, now);
                track.leftAt = null;
            }
        }
        for (const track of tracks.current.values()) {
            if (chosenKeys.has(track.key)) continue;
            // Still reported (beyond the radius, lower, or a fifth aircraft):
            // keep it flying true while it fades out.
            const plane = reported.get(track.key);
            if (plane) updateTrack(track, plane, receivedAt, now);
            if (track.leftAt === null) track.leftAt = now;
        }
        setEntries(entriesOf(tracks.current));
        run();
    }, [aircraft, receivedAt, radiusKm, minAltitudeFt, run]);

    // A new brightness (Settings, quiet hours) shows on the next frame.
    useEffect(() => { run(); }, [intensity, run]);

    // New elements get their first position before they are painted.
    useEffect(() => { run(); }, [entries, run]);

    useEffect(() => {
        const onResize = () => { viewport.current = { width: window.innerWidth, height: window.innerHeight }; };
        window.addEventListener('resize', onResize);
        return () => {
            window.removeEventListener('resize', onResize);
            if (frame.current) cancelAnimationFrame(frame.current);
            frame.current = 0;
        };
    }, []);

    const bind = (key: string, part: keyof Nodes) => (element: HTMLDivElement | null) => {
        const known = nodes.current.get(key) ?? { craft: null, rotor: null };
        known[part] = element;
        if (!known.craft && !known.rotor) nodes.current.delete(key);
        else nodes.current.set(key, known);
    };

    if (entries.length === 0) return null;

    return (
        <div
            className="flyover-sky"
            role="group"
            aria-label={t('flyover.label')}
            style={{ '--flyover-scale': String(scale), '--flyover-intensity': String(intensity) } as React.CSSProperties}
        >
            {entries.map(({ key, aircraft: plane, leaving }) => {
                const kind = outlineKind(plane.category);
                const label = showTags ? flyoverLabel(plane) : null;
                const name = flyoverLabel(plane) ?? plane.aircraftType ?? t('flyover.unknown');
                const select = () => onSelect(plane);
                return (
                    <div
                        key={key}
                        ref={bind(key, 'craft')}
                        className="flyover-craft"
                        data-kind={kind}
                        data-selected={selectedHex === key ? 'true' : 'false'}
                        data-leaving={leaving ? 'true' : 'false'}
                        style={{ '--flyover-size': flyoverSize(kind), opacity: 0 } as React.CSSProperties}
                    >
                        <div ref={bind(key, 'rotor')} className="flyover-rotor">
                            {hasContrail(kind) && <FlyoverContrail kind={kind} />}
                            <button
                                type="button"
                                className="flyover-hit"
                                onClick={select}
                                tabIndex={leaving ? -1 : 0}
                                aria-label={t('flyover.details', { name })}
                            >
                                <AircraftOutline kind={kind} />
                            </button>
                        </div>
                        {label && (
                            <button type="button" className="flyover-tag" onClick={select} tabIndex={-1} aria-hidden="true">
                                {label}
                            </button>
                        )}
                    </div>
                );
            })}
        </div>
    );
};

export default FlyoverSky;
