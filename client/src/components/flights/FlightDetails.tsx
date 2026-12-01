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

interface FlightDetailsProps {
    aircraft: FlightAircraft;
    /** Other aircraft in the alert zone at the same time (a small counter). */
    others?: number;
    /** Larger type for the wall display. */
    variant?: 'kiosk' | 'card';
    /** The small line above the title, in place of "Overhead" / "Test flight". */
    eyebrow?: string;
    /** An id for the title, for a dialog that names itself by it. */
    titleId?: string;
    className?: string;
}

/**
 * One flight, as the Kiosk banner, the flyover card and the Flights page show
 * it: the airline in Roman capitals, the aircraft and flight number, the route
 * with its airports, then altitude, speed, heading and distance. Sits inside a
 * glass surface; adds no glass of its own.
 */
export const FlightDetails: React.FC<FlightDetailsProps> = ({
    aircraft, others = 0, variant = 'card', eyebrow, titleId, className,
}) => {
    const { t } = useTranslation('flights');
    const kiosk = variant === 'kiosk';
    const route = routeCodes(aircraft);
    const airportNames = [aircraft.origin?.name, aircraft.destination?.name].filter(Boolean).join(' → ');
    const flight = aircraft.flightNumber && aircraft.callsign && aircraft.flightNumber !== aircraft.callsign
        ? `${aircraft.flightNumber} (${aircraft.callsign})`
        : aircraft.flightNumber ?? aircraft.callsign;
    const identity = [aircraft.aircraftType, flight, aircraft.registration].filter(Boolean).join(' · ');
    const direction = t(`compass.${compassPoint(aircraft.bearingDeg)}`);
    const heading = aircraft.trackDeg === null
        ? null
        : `${String(Math.round(aircraft.trackDeg) % 360).padStart(3, '0')}° ${t(`compass.${compassPoint(aircraft.trackDeg)}`)}`;

    // The wall banner keeps three large figures; the card adds the heading.
    const stats: Array<{ label: string; value: string | null }> = [
        { label: t('labels.altitude'), value: aircraft.onGround ? t('onGround') : formatAltitude(aircraft.altitudeFt) },
        { label: t('labels.speed'), value: formatSpeed(aircraft.groundSpeedKts) },
        ...(kiosk ? [] : [{ label: t('labels.heading'), value: heading }]),
        { label: t('labels.distance'), value: `${formatDistance(aircraft.distanceKm)} ${direction}` },
    ];

    return (
        <div className={cn('min-w-0', className)}>
            <div className="flex items-start gap-4">
                <span className={cn(
                    'section-tile flex shrink-0 items-center justify-center',
                    kiosk ? 'h-16 w-16 rounded-[1.25rem]' : 'h-14 w-14 rounded-[1.1rem]'
                )}>
                    <AircraftSilhouette
                        category={aircraft.category}
                        className={cn('icon-glow', kiosk ? 'h-11 w-11' : 'h-10 w-10')}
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
                    <h3 id={titleId} className={cn(
                        'truncate font-serif font-semibold text-foreground',
                        kiosk ? 'text-[clamp(1.5rem,3vw,2.3rem)] leading-tight' : 'text-h1'
                    )}>
                        {aircraft.airline ?? aircraft.callsign ?? t('unknownAirline')}
                    </h3>
                    {identity && <p className="truncate text-body text-muted-foreground">{identity}</p>}
                </div>
            </div>

            <div className={cn('mt-4 border-t border-border pt-4', kiosk && 'mt-5 pt-5')}>
                <p className="text-micro font-semibold uppercase tracking-[0.2em] text-muted-foreground">{t('labels.route')}</p>
                <p className={cn(
                    'text-glow-hearth font-serif font-semibold tabular-nums text-foreground',
                    kiosk ? 'text-[clamp(1.6rem,3.4vw,2.6rem)] leading-tight' : 'text-display'
                )}>
                    {route ?? t('unknownRoute')}
                </p>
                {airportNames && <p className="truncate text-caption text-muted-foreground">{airportNames}</p>}
            </div>

            <dl className={cn('mt-4 grid gap-3', kiosk ? 'mt-5 grid-cols-3' : 'grid-cols-2 sm:grid-cols-4')}>
                {stats.map((stat) => (
                    <div key={stat.label} className="min-w-0">
                        <dt className="text-micro font-semibold uppercase tracking-[0.2em] text-muted-foreground">{stat.label}</dt>
                        <dd className={cn('font-serif tabular-nums text-foreground', kiosk ? 'text-[clamp(1rem,1.7vw,1.3rem)]' : 'text-body')}>
                            {stat.value ?? '—'}
                        </dd>
                    </div>
                ))}
            </dl>
        </div>
    );
};

export default FlightDetails;
