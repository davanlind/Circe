import React from 'react';
import { useTranslation } from 'react-i18next';
import { AircraftSilhouette } from './AircraftSilhouette';
import { COMPASS_POINTS, formatDistance, type FlightAircraft } from '../../lib/flights';

interface SkyRadarProps {
    aircraft: FlightAircraft[];
    alertRadiusKm: number;
    browseRadiusKm: number;
    className?: string;
}

const SIZE = 320;
const CENTRE = SIZE / 2;
const OUTER = 146;

/**
 * The sky around home as an astrolabe: home at the centre, the browse radius
 * on the outer ring and the Kiosk alert zone as the inner gold ring. Distances
 * follow a square-root scale so the small alert zone keeps room to show what
 * crosses it. Each aircraft is drawn pointing along its track.
 */
export const SkyRadar: React.FC<SkyRadarProps> = ({ aircraft, alertRadiusKm, browseRadiusKm, className }) => {
    const { t } = useTranslation('flights');
    const ring = (km: number) => Math.sqrt(Math.min(km, browseRadiusKm) / browseRadiusKm) * OUTER;
    const alertRing = ring(alertRadiusKm);
    const middle = ring(browseRadiusKm / 2.5);

    const label = t('radar.label', { radius: formatDistance(alertRadiusKm), browse: formatDistance(browseRadiusKm) });
    return (
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={label} className={className}>
            <defs>
                <radialGradient id="sky-radar-face" cx="50%" cy="50%" r="50%">
                    <stop offset="0" style={{ stopColor: 'rgb(var(--circe-gold) / 0.16)' }} />
                    <stop offset="0.45" style={{ stopColor: 'rgb(var(--circe-purple) / 0.12)' }} />
                    <stop offset="1" style={{ stopColor: 'rgb(var(--circe-purple) / 0.04)' }} />
                </radialGradient>
            </defs>
            <circle cx={CENTRE} cy={CENTRE} r={OUTER} fill="url(#sky-radar-face)" style={{ stroke: 'rgb(var(--border))' }} strokeWidth="1.5" />
            <circle cx={CENTRE} cy={CENTRE} r={middle} fill="none" style={{ stroke: 'rgb(var(--border))' }} strokeWidth="1" strokeDasharray="2 5" />
            <line x1={CENTRE} y1={CENTRE - OUTER} x2={CENTRE} y2={CENTRE + OUTER} style={{ stroke: 'rgb(var(--border))' }} strokeWidth="1" />
            <line x1={CENTRE - OUTER} y1={CENTRE} x2={CENTRE + OUTER} y2={CENTRE} style={{ stroke: 'rgb(var(--border))' }} strokeWidth="1" />
            {/* The Kiosk alert zone: a ring of hearth light. */}
            <circle
                cx={CENTRE}
                cy={CENTRE}
                r={alertRing}
                style={{ fill: 'rgb(var(--hearth-glow) / 0.1)', stroke: 'rgb(var(--hearth))' }}
                strokeWidth="1.5"
                strokeDasharray="5 4"
            />
            {(['n', 'e', 's', 'w'] as const).map((point) => {
                const index = COMPASS_POINTS.indexOf(point);
                const angle = (index * 45 * Math.PI) / 180;
                const x = CENTRE + Math.sin(angle) * (OUTER - 12);
                const y = CENTRE - Math.cos(angle) * (OUTER - 12) + 4;
                return (
                    <text key={point} x={x} y={y} textAnchor="middle" className="fill-muted-foreground font-serif" fontSize="11">
                        {t(`compass.${point}`)}
                    </text>
                );
            })}
            <text x={CENTRE + alertRing + 3} y={CENTRE - 4} className="fill-hearth font-serif" fontSize="10">
                {formatDistance(alertRadiusKm)}
            </text>
            <text x={CENTRE + OUTER - 4} y={CENTRE + 14} textAnchor="end" className="fill-muted-foreground font-serif" fontSize="10">
                {formatDistance(browseRadiusKm)}
            </text>
            {/* Home */}
            <circle cx={CENTRE} cy={CENTRE} r="4" style={{ fill: 'rgb(var(--hearth))' }} />
            <circle cx={CENTRE} cy={CENTRE} r="9" fill="none" style={{ stroke: 'rgb(var(--hearth) / 0.5)' }} strokeWidth="1" />
            {aircraft.map((plane) => {
                const bearing = (plane.bearingDeg * Math.PI) / 180;
                const r = ring(plane.distanceKm);
                const x = CENTRE + Math.sin(bearing) * r;
                const y = CENTRE - Math.cos(bearing) * r;
                const size = plane.inAlertZone ? 26 : 18;
                return (
                    <g
                        key={plane.hex}
                        transform={`translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${plane.trackDeg ?? 0})`}
                        opacity={plane.onGround ? 0.45 : plane.inAlertZone ? 1 : 0.85}
                    >
                        <AircraftSilhouette
                            category={plane.category}
                            x={-size / 2}
                            y={-size / 2}
                            width={size}
                            height={size}
                            className={plane.inAlertZone ? 'icon-glow' : undefined}
                        />
                    </g>
                );
            })}
        </svg>
    );
};

export default SkyRadar;
