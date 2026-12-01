import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Plane } from 'lucide-react';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import { formatAltitude } from '../../lib/units';
import { formatNumber } from '../../i18n/format';
import { useWebSocketUpdates } from '../../hooks/useWebSocketUpdates';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { Card, CardContent, useToast } from '../ui';
import { RangeField, Segmented, SwitchRow } from '../app/SettingsControls';
import {
    CARD_DISPLAYS,
    CARD_SIZES,
    OVERLAY_LIMITS,
    PEEK_MS,
    overlayOf,
    type FlightOverlaySettings,
} from '../../lib/flightOverlay';
import type { FlightTrackerSettings } from '../../lib/flights';
import { AircraftPreview, CardPreview } from './FlyoverPreview';

/**
 * Settings card for the Kiosk flyover, family-wide (stored with the flight
 * tracker's settings, so the Kiosk receives them with every answer): aircraft
 * size, glow, altitude floor and tags, then the flight card's size and how
 * long it shows. Two live previews of the wall display follow every slider.
 * Changes save themselves half a second after they settle; read-only for children.
 */
const FlightOverlaySettingsCard: React.FC<{ isParent: boolean }> = ({ isParent }) => {
    const { t } = useTranslation('household');
    const { showToast } = useToast();
    const units = useUnits();
    const [overlay, setOverlay] = useState<FlightOverlaySettings | null>(null);
    const pending = useRef<Partial<FlightOverlaySettings>>({});
    const timer = useRef(0);
    const disabled = !isParent || overlay === null;

    const load = useCallback(async () => {
        try {
            const response = await api.get<{ success: boolean; data: { settings: FlightTrackerSettings } }>('/api/flights/settings');
            if (response.success && Object.keys(pending.current).length === 0) setOverlay(overlayOf(response.data.settings.overlay));
        } catch {
            setOverlay((current) => current ?? overlayOf(null));
        }
    }, []);

    useEffect(() => { void load(); }, [load]);
    useEffect(() => () => window.clearTimeout(timer.current), []);
    useWebSocketUpdates('flights', () => void load());

    const change = (update: Partial<FlightOverlaySettings>, wait = 500) => {
        setOverlay((current) => (current ? { ...current, ...update } : current));
        pending.current = { ...pending.current, ...update };
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
            const sending = pending.current;
            pending.current = {};
            api.put('/api/flights/settings', { overlay: sending }).catch(() => {
                showToast({ title: t('saveError') });
                void load();
            });
        }, wait);
    };

    const shown = overlay ?? overlayOf(null);

    return (
        <Card>
            <CardContent className="p-6">
                <div className="flex items-start gap-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-primary-soft text-primary">
                        <Plane className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                        <h3 className="text-caption font-semibold text-foreground">{t('flyover.title')}</h3>
                        <p className="mt-1 text-micro text-muted-foreground">{t('flyover.subtitle')}</p>
                        {!isParent && (
                            <p className="mt-3 flex items-center gap-1 text-micro text-muted-foreground">
                                <AlertCircle className="h-4 w-4 shrink-0" />
                                {t('parentOnly')}
                            </p>
                        )}

                        {/* Live previews of the wall display */}
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                            <AircraftPreview overlay={shown} />
                            <CardPreview overlay={shown} />
                        </div>

                        {/* Aircraft */}
                        <p className="mt-5 text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t('flyover.aircraft')}</p>
                        <div className="mt-3 space-y-4">
                            <RangeField
                                id="flyover-scale"
                                label={t('flyover.size')}
                                value={shown.aircraftScale}
                                {...OVERLAY_LIMITS.aircraftScale}
                                display={`${formatNumber(shown.aircraftScale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}×`}
                                disabled={disabled}
                                onChange={(aircraftScale) => change({ aircraftScale })}
                            />
                            <RangeField
                                id="flyover-opacity"
                                label={t('flyover.glow')}
                                value={shown.aircraftOpacity}
                                {...OVERLAY_LIMITS.aircraftOpacity}
                                display={`${Math.round(shown.aircraftOpacity * 100)}%`}
                                disabled={disabled}
                                onChange={(aircraftOpacity) => change({ aircraftOpacity })}
                            />
                            <RangeField
                                id="flyover-altitude"
                                label={t('flyover.minAltitude')}
                                value={shown.minAltitudeFt}
                                {...OVERLAY_LIMITS.minAltitudeFt}
                                display={shown.minAltitudeFt === 0 ? t('flyover.anyAltitude') : formatAltitude(shown.minAltitudeFt, units) ?? ''}
                                hint={t('flyover.minAltitudeHint')}
                                disabled={disabled}
                                onChange={(minAltitudeFt) => change({ minAltitudeFt })}
                            />
                            <SwitchRow
                                label={t('flyover.callsign')}
                                hint={t('flyover.callsignHint')}
                                checked={shown.showCallsign}
                                disabled={disabled}
                                onChange={(showCallsign) => change({ showCallsign }, 0)}
                            />
                        </div>

                        {/* The flight card */}
                        <p className="mt-6 text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t('flyover.card')}</p>
                        <div className="mt-3 space-y-4">
                            <div>
                                <p className="mb-1.5 text-caption font-medium text-foreground">{t('flyover.cardSize')}</p>
                                <Segmented
                                    label={t('flyover.cardSize')}
                                    value={shown.cardSize}
                                    disabled={disabled}
                                    onChange={(cardSize) => change({ cardSize }, 0)}
                                    options={CARD_SIZES.map((size) => ({ value: size, label: t(`flyover.sizes.${size}`) }))}
                                />
                            </div>

                            <fieldset disabled={disabled}>
                                <legend className="mb-1.5 text-caption font-medium text-foreground">{t('flyover.display')}</legend>
                                <div className="space-y-1.5">
                                    {CARD_DISPLAYS.map((mode) => (
                                        <label
                                            key={mode}
                                            className={cn(
                                                'flex cursor-pointer items-start gap-3 rounded-input border px-3 py-2.5 transition-colors',
                                                shown.cardDisplay === mode
                                                    ? 'border-primary/60 bg-primary-soft/60'
                                                    : 'border-border bg-surface-2/30 hover:bg-surface-2/60',
                                                disabled && 'cursor-not-allowed opacity-70'
                                            )}
                                        >
                                            <input
                                                type="radio"
                                                name="flyover-card-display"
                                                value={mode}
                                                checked={shown.cardDisplay === mode}
                                                onChange={() => change({ cardDisplay: mode }, 0)}
                                                className="mt-1 h-4 w-4 accent-hearth"
                                            />
                                            <span className="min-w-0">
                                                <span className="block text-caption font-medium text-foreground">{t(`flyover.modes.${mode}.label`)}</span>
                                                <span className="block text-micro text-muted-foreground">
                                                    {t(`flyover.modes.${mode}.hint`, { seconds: PEEK_MS / 1000 })}
                                                </span>
                                            </span>
                                        </label>
                                    ))}
                                </div>
                            </fieldset>

                            {shown.cardDisplay === 'timed' && (
                                <RangeField
                                    id="flyover-duration"
                                    label={t('flyover.duration')}
                                    value={shown.cardDurationSec}
                                    {...OVERLAY_LIMITS.cardDurationSec}
                                    display={t('flyover.seconds', { count: shown.cardDurationSec })}
                                    disabled={disabled}
                                    onChange={(cardDurationSec) => change({ cardDurationSec })}
                                />
                            )}
                        </div>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
};

export default FlightOverlaySettingsCard;
