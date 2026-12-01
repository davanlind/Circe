import React from 'react';
import { useTranslation } from 'react-i18next';
import { AlertCircle, Ruler } from 'lucide-react';
import type { HouseholdUnits } from '@openfamily/shared';
import { Card, CardContent, Select, useToast } from '../ui';
import { useHouseholdPreferences } from '../../contexts/HouseholdPreferencesContext';
import {
    CURRENCIES,
    REGION_PRESETS,
    REGIONS,
    currencySymbol,
    formatAltitude,
    formatDistance,
    formatKitchenQuantity,
    formatMoney,
    formatNumericDate,
    formatSpeed,
    formatTemperature,
    matchingRegion,
} from '../../lib/units';
import { formatTime } from '../../i18n/format';
import { cn } from '../../lib/utils';
import { FieldRow, Segmented } from './SettingsControls';

// A moment to show every format with: 7:42 PM on 23 November 2026.
const SAMPLE_DATE = new Date(2026, 10, 23, 19, 42);

/**
 * Settings card: the household's currency and units, one set for the whole
 * family (the Kiosk and every phone follow it). A regional preset fills them
 * all in one tap; any one can then be changed on its own. Saved at once;
 * read-only for children.
 */
const HouseholdUnitsCard: React.FC<{ isParent: boolean }> = ({ isParent }) => {
    const { t } = useTranslation('household');
    const { preferences, save } = useHouseholdPreferences();
    const { showToast } = useToast();
    const units = preferences.units;
    const region = matchingRegion(units);

    const change = async (update: Partial<HouseholdUnits>) => {
        try {
            await save({ units: update });
        } catch {
            showToast({ title: t('saveError') });
        }
    };

    // The sample line in these units (the provider has made them the active
    // ones, so formatTime is already on the household's clock).
    const sampleTime = formatTime(SAMPLE_DATE);
    const sample = [
        formatMoney(1234.5, units),
        formatTemperature(21, units, true),
        formatAltitude(4200, units),
        formatSpeed(210, units),
        formatDistance(2.4, units),
        sampleTime,
        formatNumericDate(SAMPLE_DATE, units),
        formatKitchenQuantity(250, 'g', units),
    ].join(' · ');

    const disabled = !isParent;

    return (
        <Card>
            <CardContent className="p-6">
                <div className="flex items-start gap-4">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-primary-soft text-primary">
                        <Ruler className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                        <h3 className="text-caption font-semibold text-foreground">{t('units.title')}</h3>
                        <p className="mt-1 text-micro text-muted-foreground">{t('units.subtitle')}</p>
                        {!isParent && (
                            <p className="mt-3 flex items-center gap-1 text-micro text-muted-foreground">
                                <AlertCircle className="h-4 w-4 shrink-0" />
                                {t('parentOnly')}
                            </p>
                        )}

                        {/* One-click regional presets */}
                        <p className="mt-4 text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t('units.presets')}</p>
                        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                            {REGIONS.map((code) => (
                                <button
                                    key={code}
                                    type="button"
                                    disabled={disabled}
                                    aria-pressed={region === code}
                                    onClick={() => void change({ ...REGION_PRESETS[code] })}
                                    className={cn(
                                        'rounded-input border px-3 py-2 text-left transition-colors focus-circe-gold disabled:cursor-not-allowed disabled:opacity-60',
                                        region === code
                                            ? 'border-primary bg-primary-soft text-primary'
                                            : 'border-border bg-surface-2/40 text-foreground hover:bg-surface-2'
                                    )}
                                >
                                    <span className="block font-serif text-caption font-semibold">{t(`regions.${code}`)}</span>
                                    <span className="block text-micro text-muted-foreground">
                                        {REGION_PRESETS[code].currency} · {REGION_PRESETS[code].temperature === 'celsius' ? '°C' : '°F'} · {REGION_PRESETS[code].distance}
                                    </span>
                                </button>
                            ))}
                        </div>
                        <p className="mt-1.5 text-micro text-muted-foreground">
                            {region ? t('units.presetActive', { region: t(`regions.${region}`) }) : t('units.presetCustom')}
                        </p>

                        <div className="mt-5 space-y-4">
                            <FieldRow label={t('units.currency')}>
                                <div className="flex flex-wrap items-center gap-2">
                                    <div className={cn('min-w-[12rem] flex-1', disabled && 'pointer-events-none opacity-60')}>
                                        <Select
                                            value={units.currency}
                                            onValueChange={(value) => void change({ currency: value as HouseholdUnits['currency'] })}
                                            options={CURRENCIES.map((code) => ({
                                                value: code,
                                                label: `${t(`currencies.${code}`)} (${currencySymbol({ ...units, currency: code })})`,
                                            }))}
                                        />
                                    </div>
                                    <Segmented
                                        label={t('units.symbol')}
                                        value={units.currencyDisplay}
                                        disabled={disabled}
                                        onChange={(value) => void change({ currencyDisplay: value })}
                                        options={[
                                            { value: 'narrowSymbol', label: formatMoney(5, { ...units, currencyDisplay: 'narrowSymbol' }) },
                                            { value: 'symbol', label: formatMoney(5, { ...units, currencyDisplay: 'symbol' }) },
                                        ]}
                                    />
                                </div>
                            </FieldRow>

                            <FieldRow label={t('units.temperature')}>
                                <Segmented
                                    label={t('units.temperature')}
                                    value={units.temperature}
                                    disabled={disabled}
                                    onChange={(value) => void change({ temperature: value })}
                                    options={[{ value: 'celsius', label: '°C' }, { value: 'fahrenheit', label: '°F' }]}
                                />
                            </FieldRow>

                            <FieldRow label={t('units.altitude')} hint={t('units.flightHint')}>
                                <Segmented
                                    label={t('units.altitude')}
                                    value={units.altitude}
                                    disabled={disabled}
                                    onChange={(value) => void change({ altitude: value })}
                                    options={[
                                        { value: 'ft', label: 'ft' },
                                        { value: 'm', label: 'm' },
                                        { value: 'both', label: 'ft · m' },
                                    ]}
                                />
                            </FieldRow>

                            <FieldRow label={t('units.speed')}>
                                <Segmented
                                    label={t('units.speed')}
                                    value={units.speed}
                                    disabled={disabled}
                                    onChange={(value) => void change({ speed: value })}
                                    options={[
                                        { value: 'kmh', label: 'km/h' },
                                        { value: 'kt', label: 'kt' },
                                        { value: 'mph', label: 'mph' },
                                        { value: 'both', label: 'kt · km/h' },
                                    ]}
                                    wrap
                                />
                            </FieldRow>

                            <FieldRow label={t('units.distance')}>
                                <Segmented
                                    label={t('units.distance')}
                                    value={units.distance}
                                    disabled={disabled}
                                    onChange={(value) => void change({ distance: value })}
                                    options={[
                                        { value: 'km', label: 'km' },
                                        { value: 'mi', label: 'mi' },
                                        { value: 'nm', label: 'nm' },
                                    ]}
                                />
                            </FieldRow>

                            <FieldRow label={t('units.clock')}>
                                <Segmented
                                    label={t('units.clock')}
                                    value={units.clock}
                                    disabled={disabled}
                                    onChange={(value) => void change({ clock: value })}
                                    options={[
                                        { value: '12h', label: t('units.clock12') },
                                        { value: '24h', label: t('units.clock24') },
                                    ]}
                                />
                            </FieldRow>

                            <FieldRow label={t('units.date')}>
                                <Segmented
                                    label={t('units.date')}
                                    value={units.dateOrder}
                                    disabled={disabled}
                                    onChange={(value) => void change({ dateOrder: value })}
                                    options={[
                                        { value: 'DMY', label: 'DD/MM/YYYY' },
                                        { value: 'MDY', label: 'MM/DD/YYYY' },
                                        { value: 'YMD', label: 'YYYY-MM-DD' },
                                    ]}
                                    wrap
                                />
                            </FieldRow>

                            <FieldRow label={t('units.kitchen')} hint={t('units.kitchenHint')}>
                                <Segmented
                                    label={t('units.kitchen')}
                                    value={units.kitchen}
                                    disabled={disabled}
                                    onChange={(value) => void change({ kitchen: value })}
                                    options={[
                                        { value: 'metric', label: t('units.metric') },
                                        { value: 'imperial', label: t('units.imperial') },
                                    ]}
                                />
                            </FieldRow>
                        </div>

                        {/* Everything at once, as the family will read it. */}
                        <div className="mt-5 rounded-input border border-hearth/30 bg-hearth/5 px-3 py-2.5">
                            <p className="text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t('units.sample')}</p>
                            <p className="mt-1 font-serif text-caption tabular-nums text-foreground">{sample}</p>
                        </div>
                    </div>
                </div>
            </CardContent>
        </Card>
    );
};

export default HouseholdUnitsCard;
