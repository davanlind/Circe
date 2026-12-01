import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import type { FlightCardSize } from '../../lib/flightOverlay';
import {
    compassPoint,
    formatAltitude,
    formatDistance,
    formatSpeed,
    routeCodes,
    type FlightAircraft,
} from '../../lib/flights';
import { cn } from '../../lib/utils';
import { AircraftSilhouette } from './AircraftSilhouette';
import { FlightDetails, LocalFlightBadge, flightIdentity, flightNumberLine, flightTitle } from './FlightDetails';

/**
 * The flight card of the Kiosk flyover: a pane of clear, faintly refractive
 * glass (see .flight-glass in design/liquid-glass.css) so the schedule beneath
 * stays readable through it. Three sizes: a slim glass bar (compact, the
 * default), a balanced card (medium) and the full detail card (large).
 *
 * The card is itself the fixed, animated element: its opacity and transform
 * change on the glass, never on a wrapper, because an ancestor with opacity
 * would cut Chromium's backdrop-filter off from what lies behind it.
 */

/** The refraction behind the card in Chromium: soft noise bending the backdrop a pixel or three. */
export const GlassRefractionFilter: React.FC = () => (
    <svg className="flight-glass-defs" width="0" height="0" aria-hidden="true" focusable="false">
        <filter id="circe-glass-refraction" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
            <feTurbulence type="fractalNoise" baseFrequency="0.006 0.011" numOctaves="2" seed="11" result="noise" />
            <feGaussianBlur in="noise" stdDeviation="2.4" result="smooth" />
            <feDisplacementMap in="SourceGraphic" in2="smooth" scale="7" xChannelSelector="R" yChannelSelector="G" />
        </filter>
    </svg>
);

const reducedTransparency = (): boolean =>
    typeof document !== 'undefined'
    && (document.documentElement.dataset.transparency === 'reduced'
        || window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches === true);

export interface FlightCardProps {
    aircraft: FlightAircraft;
    size: FlightCardSize;
    /** Fade state: false fades the card out (it is unmounted afterwards). */
    shown: boolean;
    /** The aircraft is no longer reported around home. */
    gone?: boolean;
    /** Other aircraft in the alert zone at the same time. */
    others?: number;
    /** A timed card: the hairline drains over this many ms. */
    timerMs?: number | null;
    /** Restarts the hairline (a new card, a new tap). */
    timerKey?: string | number;
    /** Opened by itself (a polite announcement) or by a tap (a small dialog). */
    automatic?: boolean;
    onClose?: () => void;
    /** Drawn inside the Settings preview: placed in its box, no keys, no focus. */
    preview?: boolean;
}

export const FlightCard: React.FC<FlightCardProps> = ({
    aircraft, size, shown, gone = false, others = 0, timerMs = null, timerKey, automatic = false, onClose, preview = false,
}) => {
    const { t } = useTranslation('flights');
    const closeButton = useRef<HTMLButtonElement>(null);
    const titleId = `flight-card-${preview ? 'preview-' : ''}${aircraft.hex}`;

    useEffect(() => {
        if (preview || !onClose) return undefined;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose, preview]);

    // Keyboard users land on the card; a tap on the wall display does not move focus.
    useEffect(() => {
        if (preview) return;
        if (document.activeElement instanceof HTMLElement && document.activeElement.classList.contains('flyover-hit')) {
            closeButton.current?.focus({ preventScroll: true });
        }
    }, [aircraft.hex, preview]);

    const eyebrow = gone
        ? t('flyover.gone')
        : aircraft.simulated
            ? t('simulated')
            : aircraft.inAlertZone ? t('overhead') : t('flyover.nearby');
    const title = flightTitle(aircraft, t);
    const route = routeCodes(aircraft);
    const altitude = aircraft.onGround ? t('onGround') : formatAltitude(aircraft.altitudeFt);
    const speed = formatSpeed(aircraft.groundSpeedKts);
    const distance = `${formatDistance(aircraft.distanceKm)} ${t(`compass.${compassPoint(aircraft.bearingDeg)}`)}`;

    const closeControl = onClose && (
        <button
            ref={closeButton}
            type="button"
            onClick={onClose}
            tabIndex={preview ? -1 : 0}
            className={cn(
                'flex shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-circe-gold',
                size === 'compact' ? 'h-10 w-10' : 'absolute right-2.5 top-2.5 h-11 w-11'
            )}
            aria-label={t('flyover.close')}
        >
            <X className="h-5 w-5" aria-hidden="true" />
        </button>
    );

    let body: React.ReactNode;
    if (size === 'compact') {
        body = (
            <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center">
                    <AircraftSilhouette
                        category={aircraft.category}
                        className="icon-glow h-8 w-8"
                        style={{ transform: `rotate(${aircraft.trackDeg ?? 0}deg)` }}
                    />
                </span>
                <div className="flex min-w-0 flex-1 items-baseline gap-x-3 overflow-hidden whitespace-nowrap">
                    <span id={titleId} className="truncate font-serif text-[1.15rem] font-semibold leading-tight text-foreground">{title}</span>
                    {flightNumberLine(aircraft) && flightNumberLine(aircraft) !== title && (
                        <span className="hidden shrink-0 font-serif text-caption tabular-nums text-muted-foreground sm:inline">
                            {aircraft.flightNumber ?? aircraft.callsign}
                        </span>
                    )}
                    {route
                        ? <span className="shrink-0 font-serif text-body font-semibold tabular-nums text-hearth">{route}</span>
                        : <LocalFlightBadge className="shrink-0 self-center" />}
                    {altitude && <span className="hidden shrink-0 font-serif text-caption tabular-nums text-foreground md:inline">{altitude}</span>}
                    {speed && <span className="hidden shrink-0 font-serif text-caption tabular-nums text-muted-foreground lg:inline">{speed}</span>}
                </div>
                {others > 0 && (
                    <span className="shrink-0 rounded-full border border-hearth/40 bg-hearth/10 px-2 py-0.5 text-micro font-semibold text-hearth">
                        +{others}
                    </span>
                )}
                {closeControl}
            </div>
        );
    } else if (size === 'medium') {
        const identity = flightIdentity(aircraft, title);
        body = (
            <div className="min-w-0 pr-9">
                <div className="flex items-start gap-3">
                    <span className="section-tile flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.9rem]">
                        <AircraftSilhouette
                            category={aircraft.category}
                            className="icon-glow h-8 w-8"
                            style={{ transform: `rotate(${aircraft.trackDeg ?? 0}deg)` }}
                        />
                    </span>
                    <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 text-micro font-semibold uppercase tracking-[0.2em] text-hearth">
                            {eyebrow}
                            {others > 0 && <span className="normal-case tracking-normal">· {t('moreOverhead', { number: others })}</span>}
                        </p>
                        <h3 id={titleId} className="truncate font-serif text-[1.35rem] font-semibold leading-tight text-foreground">{title}</h3>
                        {identity && <p className="truncate text-caption text-muted-foreground">{identity}</p>}
                    </div>
                </div>
                <div className="mt-2.5 flex min-w-0 items-baseline gap-2">
                    {route ? (
                        <>
                            <span className="shrink-0 font-serif text-h2 font-semibold tabular-nums text-foreground">{route}</span>
                            {aircraft.destination?.name && (
                                <span className="truncate text-micro text-muted-foreground">{aircraft.destination.name}</span>
                            )}
                        </>
                    ) : <LocalFlightBadge />}
                </div>
                <dl className="mt-2.5 grid grid-cols-3 gap-2">
                    {[
                        { label: t('labels.altitude'), value: altitude },
                        { label: t('labels.speed'), value: speed },
                        { label: t('labels.distance'), value: distance },
                    ].map((stat) => (
                        <div key={stat.label} className="min-w-0">
                            <dt className="text-[0.68rem] font-semibold uppercase tracking-[0.18em] text-muted-foreground">{stat.label}</dt>
                            <dd className="truncate font-serif text-caption tabular-nums text-foreground">{stat.value ?? '—'}</dd>
                        </div>
                    ))}
                </dl>
            </div>
        );
    } else {
        body = (
            <>
                <FlightDetails aircraft={aircraft} others={others} eyebrow={eyebrow} titleId={titleId} className="pr-10" />
            </>
        );
    }

    const role = preview ? undefined : automatic ? 'status' : 'dialog';
    return (
        <div
            className="flight-glass"
            data-size={size}
            data-shown={shown ? 'true' : 'false'}
            data-gone={gone ? 'true' : 'false'}
            data-preview={preview ? 'true' : 'false'}
            role={role}
            aria-live={automatic && !preview ? 'polite' : undefined}
            aria-modal={role === 'dialog' ? false : undefined}
            aria-labelledby={role ? titleId : undefined}
            aria-hidden={preview ? true : undefined}
        >
            {!reducedTransparency() && <GlassRefractionFilter />}
            {body}
            {timerMs ? (
                <span
                    key={timerKey}
                    className="flight-glass-timer"
                    style={{ '--flight-card-ms': `${timerMs}ms` } as React.CSSProperties}
                    aria-hidden="true"
                />
            ) : null}
        </div>
    );
};

export default FlightCard;
