import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FlightAircraft } from '@openfamily/shared';
import type { FlightOverlaySettings } from '../../lib/flightOverlay';
import { autoCardDuration } from '../../lib/flightOverlay';
import { formatTime } from '../../i18n/format';
import { cn } from '../../lib/utils';
import { AircraftOutline, FlyoverContrail, hasContrail, type OutlineKind } from './AircraftOutline';
import { FlightCard } from './FlightCard';

/**
 * The live previews of Settings > Kiosk flyover: a miniature of the wall
 * display (dark Celestial, 1280 x 800 drawn at the box's width) with the real
 * outlines at the chosen size and glow, or the real flight card at the chosen
 * size, over a mock "Today's schedule" so the glass can be judged against
 * what it will cover. Drawn with the Kiosk's own classes, so what is seen
 * here is what the tablet shows.
 */

const STAGE_WIDTH = 1280;
const STAGE_HEIGHT = 800;

/** The outlines' size on a 1280 x 800 Kiosk at scale 1 (FlyoverSky's clamp() resolved for it), px. */
const STAGE_SIZE: Record<OutlineKind, number> = { heavy: 180, jet: 144, prop: 115.2, helicopter: 129.6, unknown: 105.6 };

const at = (hours: number, minutes: number) => {
    const date = new Date();
    date.setHours(hours, minutes, 0, 0);
    return date;
};

/** A miniature Kiosk: the stage is drawn at 1280 x 800 and scaled to the box. */
const KioskStage: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => {
    const { t } = useTranslation('kiosk');
    const box = useRef<HTMLDivElement>(null);
    const [scale, setScale] = useState(0.25);

    useEffect(() => {
        const element = box.current;
        if (!element) return undefined;
        const measure = () => setScale(element.clientWidth / STAGE_WIDTH);
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const rows: Array<[Date, string]> = [[at(9, 0), '62%'], [at(15, 30), '48%'], [at(18, 30), '70%']];

    return (
        <figure className="min-w-0">
            <div
                ref={box}
                className="dark relative aspect-[16/10] w-full overflow-hidden rounded-[1rem] border border-hearth/30 shadow-[0_0_24px_-8px_rgb(var(--hearth-glow)/0.35)]"
                aria-hidden="true"
            >
                <div
                    className="flyover-stage absolute left-0 top-0 origin-top-left text-foreground"
                    style={{ width: STAGE_WIDTH, height: STAGE_HEIGHT, transform: `scale(${scale})`, background: 'var(--circe-ambient)' }}
                >
                    {/* The Kiosk beneath: clock, Today's schedule, a side card. */}
                    <div className="text-glow-hearth absolute left-12 top-8 font-serif text-[5rem] font-semibold leading-none tabular-nums">
                        {formatTime(at(7, 42))}
                    </div>
                    <div className="glass-card absolute left-12 top-[10.5rem] h-[33rem] w-[49rem] p-8">
                        <p className="mb-4 font-serif text-[2rem]">{t('schedule')}</p>
                        <div className="divide-y divide-border">
                            {rows.map(([time, width]) => (
                                <div key={time.getHours()} className="flex items-center gap-6 py-5">
                                    <span className="w-[9rem] whitespace-nowrap font-serif text-[1.8rem] tabular-nums text-muted-foreground">{formatTime(time)}</span>
                                    <span className="h-5 rounded-full bg-foreground/70" style={{ width }} />
                                </div>
                            ))}
                        </div>
                    </div>
                    <div className="glass-card absolute right-12 top-[10.5rem] h-[15rem] w-[24rem] p-6">
                        <span className="block h-6 w-40 rounded-full bg-hearth/60" />
                        <span className="mt-6 block h-4 w-60 rounded-full bg-foreground/50" />
                        <span className="mt-4 block h-4 w-48 rounded-full bg-foreground/50" />
                    </div>
                    <div className="glass-card absolute right-12 top-[27rem] h-[16.5rem] w-[24rem] p-6">
                        <span className="block h-6 w-32 rounded-full bg-hearth/60" />
                        <span className="mt-6 block h-4 w-56 rounded-full bg-foreground/50" />
                        <span className="mt-4 block h-4 w-44 rounded-full bg-foreground/50" />
                    </div>
                    {children}
                </div>
            </div>
            <figcaption className="mt-1.5 text-center text-micro text-muted-foreground">{label}</figcaption>
        </figure>
    );
};

/** One outline on the stage, as FlyoverSky draws it. */
const StageCraft: React.FC<{
    kind: OutlineKind; x: number; y: number; heading: number; tag: string; overlay: FlightOverlaySettings;
}> = ({ kind, x, y, heading, tag, overlay }) => (
    <div
        className="flyover-craft"
        style={{
            '--flyover-size': `${STAGE_SIZE[kind] * overlay.aircraftScale}px`,
            transform: `translate3d(${x}px, ${y}px, 0)`,
            opacity: overlay.aircraftOpacity,
        } as React.CSSProperties}
    >
        <div className="flyover-rotor" style={{ transform: `rotate(${heading}deg)` }}>
            {hasContrail(kind) && <FlyoverContrail kind={kind} />}
            <span className="flyover-hit" style={{ pointerEvents: 'none' }}>
                <AircraftOutline kind={kind} />
            </span>
        </div>
        {overlay.showCallsign && <span className="flyover-tag" style={{ pointerEvents: 'none' }}>{tag}</span>}
    </div>
);

/** The aircraft preview: a jet and a helicopter crossing the miniature Kiosk. */
export const AircraftPreview: React.FC<{ overlay: FlightOverlaySettings }> = ({ overlay }) => {
    const { t } = useTranslation('household');
    return (
        <KioskStage label={t('flyover.previewAircraft')}>
            <div className="absolute inset-0" style={{ '--flyover-intensity': String(overlay.aircraftOpacity) } as React.CSSProperties}>
                <StageCraft kind="jet" x={470} y={420} heading={52} tag="QF401" overlay={overlay} />
                <StageCraft kind="helicopter" x={960} y={250} heading={300} tag="POL30" overlay={overlay} />
            </div>
        </KioskStage>
    );
};

/** A Qantas 737 overhead, for the card preview. */
const SAMPLE: FlightAircraft = {
    hex: 'preview', callsign: 'QFA401', flightNumber: 'QF401', airline: 'Qantas', aircraftType: 'Boeing 737-800',
    typeCode: 'B738', registration: 'VH-VXA', altitudeFt: 4200, onGround: false, groundSpeedKts: 210, trackDeg: 52,
    verticalRateFpm: 0, distanceKm: 1.2, bearingDeg: 40, positionAgeSec: 0,
    origin: { code: 'MEL', iata: 'MEL', icao: 'YMML', name: 'Melbourne Airport' },
    destination: { code: 'SYD', iata: 'SYD', icao: 'YSSY', name: 'Sydney Kingsford Smith Airport' },
    category: 'narrowbody', inAlertZone: true, simulated: false,
};

/** The card preview: the real card, at the chosen size and timing, over the schedule. */
export const CardPreview: React.FC<{ overlay: FlightOverlaySettings; className?: string }> = ({ overlay, className }) => {
    const { t } = useTranslation('household');
    const duration = overlay.cardDisplay === 'timed' ? autoCardDuration(overlay) : null;
    return (
        <div className={cn('min-w-0', className)}>
            <KioskStage label={t('flyover.previewCard')}>
                <FlightCard
                    aircraft={SAMPLE}
                    size={overlay.cardSize}
                    shown
                    timerMs={duration}
                    timerKey={`${overlay.cardDisplay}-${overlay.cardDurationSec}`}
                    automatic={overlay.cardDisplay !== 'tap'}
                    onClose={() => undefined}
                    preview
                />
            </KioskStage>
        </div>
    );
};
