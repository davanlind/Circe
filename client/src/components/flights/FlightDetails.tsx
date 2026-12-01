import React from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../../lib/utils';
import {
    compassPoint,
    formatAltitude,
    formatDistance,
    formatSpeed,
    routeCodes,
    type FlightAircraft,
} from '../../lib/flights';
import { AircraftSilhouette } from './AircraftSilhouette';

/** The card's title: the airline, else whatever names the aircraft. */
export const flightTitle = (aircraft: FlightAircraft, t: (key: string) => string): string =>
    aircraft.airline ?? aircraft.callsign ?? aircraft.registration ?? aircraft.aircraftType ?? t('flights:unknownAirline');

/** "QF401 (QFA401)", the flight number and the callsign when they differ. */
export const flightNumberLine = (aircraft: FlightAircraft): string | null =>
    aircraft.flightNumber && aircraft.callsign && aircraft.flightNumber !== aircraft.callsign
        ? `${aircraft.flightNumber} (${aircraft.callsign})`
        : aircraft.flightNumber ?? aircraft.callsign;

/** "Boeing 737-800 · QF401 (QFA401) · VH-VXA", without what the title already says. */
export const flightIdentity = (aircraft: FlightAircraft, title: string): string =>
    [aircraft.aircraftType, flightNumberLine(aircraft), aircraft.registration]
        .filter((part): part is string => Boolean(part) && part !== title)
        .join(' · ');

/**
 * A helicopter, a training flight or a private plane flies no airline route:
 * a small muted badge says so instead of a large "route unknown".
 */
export const LocalFlightBadge: React.FC<{ className?: string }> = ({ className }) => {
    const { t } = useTranslation('flights');
    return (
        <span className={cn(
            'inline-flex items-center whitespace-nowrap rounded-full border border-border/70 bg-surface-2/40 px-2.5 py-0.5 text-micro font-semibold uppercase tracking-[0.14em] text-muted-foreground',
            className
        )}>
            {t('localFlight')}
        </span>
    );
};

interface FlightDetailsProps {
    aircraft: FlightAircraft;
    /** Other aircraft in the alert zone at the same time (a small counter). */
    others?: number;
    /** The small line above the title, in place of "Overhead" / "Test flight". */
    eyebrow?: string;
    /** An id for the title, for a dialog that names itself by it. */
    titleId?: string;
    className?: string;
}

/**
 * One flight in full, as the large flyover card and the Flights page show it:
 * the airline in Roman capitals, the aircraft and flight number, the route
 * with its airports (or a Local / private flight badge), then altitude, speed,
 * heading and distance in the household's units. Adds no glass of its own.
 */
export const FlightDetails: React.FC<FlightDetailsProps> = ({ aircraft, others = 0, eyebrow, titleId, className }) => {
    const { t } = useTranslation('flights');
    const route = routeCodes(aircraft);
    const airportNames = [aircraft.origin?.name, aircraft.destination?.name].filter(Boolean).join(' → ');
    const title = flightTitle(aircraft, t);
    const identity = flightIdentity(aircraft, title);
    const direction = t(`compass.${compassPoint(aircraft.bearingDeg)}`);
    const heading = aircraft.trackDeg === null
        ? null
        : `${String(Math.round(aircraft.trackDeg) % 360).padStart(3, '0')}° ${t(`compass.${compassPoint(aircraft.trackDeg)}`)}`;

    const stats: Array<{ label: string; value: string | null }> = [
        { label: t('labels.altitude'), value: aircraft.onGround ? t('onGround') : formatAltitude(aircraft.altitudeFt) },
        { label: t('labels.speed'), value: formatSpeed(aircraft.groundSpeedKts) },
        { label: t('labels.heading'), value: heading },
        { label: t('labels.distance'), value: `${formatDistance(aircraft.distanceKm)} ${direction}` },
    ];

    return (
        <div className={cn('min-w-0', className)}>
            <div className="flex items-start gap-4">
                <span className="section-tile flex h-14 w-14 shrink-0 items-center justify-center rounded-[1.1rem]">
                    <AircraftSilhouette
                        category={aircraft.category}
                        className="icon-glow h-10 w-10"
                        style={{ transform: `rotate(${aircraft.trackDeg ?? 0}deg)` }}
                    />
                </span>
                <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-3">
                        <p className="text-micro font-semibold uppercase tracking-[0.2em] text-hearth">
                            {eyebrow ?? (aircraft.simulated ? t('simulated') : t('overhead'))}
                        </p>
                        {others > 0 && (
                            <span className="shrink-0 rounded-full border border-hearth/40 bg-hearth/10 px-2.5 py-0.5 text-micro font-semibold text-hearth">
                                {t('moreOverhead', { number: others })}
                            </span>
                        )}
                    </div>
                    <h3 id={titleId} className="truncate font-serif text-h1 font-semibold text-foreground">{title}</h3>
                    {identity && <p className="truncate text-body text-muted-foreground">{identity}</p>}
                </div>
            </div>

            {route ? (
                <div className="mt-4 border-t border-border pt-4">
                    <p className="text-micro font-semibold uppercase tracking-[0.2em] text-muted-foreground">{t('labels.route')}</p>
                    <p className="text-glow-hearth font-serif text-display font-semibold tabular-nums text-foreground">{route}</p>
                    {airportNames && <p className="truncate text-caption text-muted-foreground">{airportNames}</p>}
                </div>
            ) : (
                <div className="mt-3">
                    <LocalFlightBadge />
                </div>
            )}

            <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {stats.map((stat) => (
                    <div key={stat.label} className="min-w-0">
                        <dt className="text-micro font-semibold uppercase tracking-[0.2em] text-muted-foreground">{stat.label}</dt>
                        <dd className="font-serif text-body tabular-nums text-foreground">{stat.value ?? '—'}</dd>
                    </div>
                ))}
            </dl>
        </div>
    );
};

export default FlightDetails;
