import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import type { FlightAircraft } from '../../lib/flights';
import { FlightDetails } from './FlightDetails';

/**
 * The card a tapped aircraft opens: the flight in full (airline, flight number,
 * aircraft, route, altitude, speed, heading, distance), on the same hearth-lit
 * control glass as the flyover banner, where the banner sits. It follows the
 * aircraft live, says so when the aircraft has left, and closes with its
 * button, Escape, or by itself a little after the aircraft has gone.
 */

export interface FlightCardProps {
    aircraft: FlightAircraft;
    /** The aircraft is no longer reported around home. */
    gone: boolean;
    onClose: () => void;
}

export const FlightCard: React.FC<FlightCardProps> = ({ aircraft, gone, onClose }) => {
    const { t } = useTranslation('flights');
    const closeButton = useRef<HTMLButtonElement>(null);
    const titleId = `flight-card-${aircraft.hex}`;

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    // Keyboard users land on the card; a tap on the wall display does not move focus.
    useEffect(() => {
        if (document.activeElement instanceof HTMLElement && document.activeElement.classList.contains('flyover-hit')) {
            closeButton.current?.focus({ preventScroll: true });
        }
    }, [aircraft.hex]);

    const eyebrow = gone
        ? t('flyover.gone')
        : aircraft.simulated
            ? t('simulated')
            : aircraft.inAlertZone ? t('overhead') : t('flyover.nearby');

    return (
        <div className="flight-card-wrap" role="dialog" aria-modal="false" aria-labelledby={titleId}>
            <div className="flight-banner relative p-5 sm:p-6" data-gone={gone ? 'true' : 'false'}>
                <button
                    ref={closeButton}
                    type="button"
                    onClick={onClose}
                    className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-circe-gold"
                    aria-label={t('flyover.close')}
                >
                    <X className="h-5 w-5" aria-hidden="true" />
                </button>
                <FlightDetails aircraft={aircraft} eyebrow={eyebrow} titleId={titleId} className="pr-10" />
            </div>
        </div>
    );
};

export default FlightCard;
