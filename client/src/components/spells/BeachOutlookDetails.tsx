import React from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUp, CloudRain, ExternalLink, MapPin, Sun, Thermometer, Waves, Wind, type LucideIcon } from 'lucide-react';
import { Badge, Button } from '../ui';
import { formatHour, formatNumber } from '../../i18n/format';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { formatTemperature, formatWaveHeight } from '../../lib/units';
import { cn } from '../../lib/utils';
import {
    SHELTER_TONE,
    VERDICT_TONE,
    compassPointOf,
    formatWind,
    type BeachOutlook,
    type BeachPopularityTier,
    type CompassPoint,
    type CrowdLevel,
    type WaterQualityStatus,
} from '../../lib/spells';

const CROWD_VARIANT: Record<CrowdLevel, 'success' | 'primary' | 'warning' | 'danger'> = {
    quiet: 'success',
    moderate: 'primary',
    busy: 'warning',
    packed: 'danger',
};

const hourOf = (hour: number): string => {
    const date = new Date();
    date.setHours(hour, 0, 0, 0);
    return formatHour(date);
};

export const beachLinkClass = 'inline-flex min-h-[2.75rem] items-center gap-1.5 rounded-pill border border-border px-3 py-1.5 text-caption font-medium text-foreground transition-colors hover:border-hearth/50 hover:text-hearth focus-circe-gold';

/** The water quality badge: the 48-hour post-rain caution, or the dry-spell reminder to check the EPA. */
export const WaterBadge: React.FC<{ status: WaterQualityStatus; className?: string }> = ({ status, className }) => {
    const { t } = useTranslation('spells');
    return (
        <Badge variant={status === 'post_rain_caution' ? 'warning' : 'default'} className={cn('whitespace-normal', className)}>
            <Waves className="mr-1 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {t(`water.${status}`)}
        </Badge>
    );
};

/** The arrow points where the wind or the swell goes. */
const Arrow: React.FC<{ from: number }> = ({ from }) => (
    <ArrowUp className="h-4 w-4 shrink-0 text-hearth" style={{ transform: `rotate(${from + 180}deg)` }} aria-hidden="true" />
);

const Fact: React.FC<{ icon: LucideIcon; label: string; value: React.ReactNode; more?: string | null; from?: number | null }> = ({ icon: Icon, label, value, more, from }) => (
    <div className="min-w-0 rounded-input border border-border bg-surface-2/40 px-3 py-2">
        <dt className="flex items-center gap-1.5 text-micro text-muted-foreground">
            <Icon className="h-3.5 w-3.5 shrink-0 text-hearth" aria-hidden="true" />{label}
        </dt>
        <dd>
            <span className="flex items-center gap-1 text-body font-semibold tabular-nums text-foreground">
                {from !== null && from !== undefined && <Arrow from={from} />}{value}
            </span>
            {more && <span className="block text-micro tabular-nums text-muted-foreground">{more}</span>}
        </dd>
    </div>
);

/** The weather and the sea at the beach itself, in the household's units. What is not known is left out. */
const Facts: React.FC<{ outlook: BeachOutlook }> = ({ outlook }) => {
    const { t } = useTranslation('spells');
    const units = useUnits();
    const { now, day, rainBeforeMm, marine, marineStatus, live } = outlook.conditions;
    if (!day) return null;

    const temp = now && now.tempC !== null ? now.tempC : null;
    const wind = now && now.windKmh !== null
        ? { kmh: now.windKmh, gust: now.windGustKmh, from: now.windDirectionDeg }
        : { kmh: day.windMaxKmh, gust: day.windGustKmh, from: day.windDirectionDeg };
    const from = (degrees: number | null) => (degrees === null ? null : t('facts.from', { dir: t(`compassShort.${compassPointOf(degrees)}`) }));
    const joined = (...parts: Array<string | null>) => parts.filter(Boolean).join(' · ') || null;

    return (
        <dl className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(7rem,1fr))] gap-2">
            <Fact
                icon={Thermometer}
                label={temp === null ? t('facts.top') : t('facts.now')}
                value={formatTemperature(temp ?? day.tempMaxC, units, true)}
                more={temp === null ? null : t('facts.topOf', { temp: formatTemperature(day.tempMaxC, units) })}
            />
            <Fact
                icon={Wind}
                label={t('facts.wind')}
                value={formatWind(wind.kmh, units)}
                from={wind.from}
                more={joined(from(wind.from), wind.gust === null ? null : t('facts.gusts', { speed: formatWind(wind.gust, units) }))}
            />
            <Fact
                icon={CloudRain}
                label={t('facts.rain')}
                value={`${formatNumber(day.rainChancePct)}%`}
                more={rainBeforeMm === null ? null : t(live ? 'facts.rain48h' : 'facts.rainBefore', { mm: formatNumber(rainBeforeMm) })}
            />
            {day.uvIndexMax !== null && (
                <Fact
                    icon={Sun}
                    label={t('facts.uvMax')}
                    value={formatNumber(Math.round(day.uvIndexMax))}
                    more={now && now.uvIndex !== null ? t('facts.uvNow', { uv: formatNumber(Math.round(now.uvIndex)) }) : null}
                />
            )}
            {marine && marine.waveHeightM !== null && (
                <Fact
                    icon={Waves}
                    label={t('facts.waves')}
                    value={formatWaveHeight(marine.waveHeightM, units)}
                    more={marine.wavePeriodS === null ? null : t('facts.period', { seconds: formatNumber(marine.wavePeriodS) })}
                />
            )}
            {marine && marine.swellHeightM !== null && (
                <Fact icon={Waves} label={t('facts.swell')} value={formatWaveHeight(marine.swellHeightM, units)} from={marine.swellDirectionDeg} more={from(marine.swellDirectionDeg)} />
            )}
            {marine && marine.seaTempC !== null && (
                <Fact icon={Thermometer} label={t('facts.water')} value={formatTemperature(marine.seaTempC, units, true)} />
            )}
            {marineStatus !== 'ok' && (
                <p className="col-span-full flex items-start gap-1.5 text-micro text-muted-foreground">
                    <Waves className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t(`facts.sea.${marineStatus}`)}
                </p>
            )}
        </dl>
    );
};

/**
 * What a beach is like on a day, for a favourite and a suggestion alike: the
 * verdict and why, how it sits in its own wind, the expected crowd, the facts,
 * and the EPA and Google Maps one tap away.
 */
export const BeachOutlookDetails: React.FC<{
    outlook: BeachOutlook;
    facingDirection: CompassPoint;
    popularityTier: BeachPopularityTier;
    customLink?: string | null;
    epaSite?: string | null;
    children?: React.ReactNode;
    /** Offered while the beach has no location. */
    onLocate?: () => void;
}> = ({ outlook, facingDirection, popularityTier, customLink, epaSite, children, onLocate }) => {
    const { t } = useTranslation('spells');
    const { verdict, shelter, crowd, quietWindow, waterQuality, conditions } = outlook;
    const ownLink = customLink && customLink !== outlook.epaUrl ? customLink : null;
    return (
        <>
            <div className="flex flex-wrap gap-1.5">
                {verdict && <Badge className={cn('font-semibold', VERDICT_TONE[verdict.level])}>{t(`verdict.${verdict.level}`)}</Badge>}
                <Badge className={shelter ? SHELTER_TONE[shelter] : undefined}>{t(`shelter.${shelter ?? 'unknown'}`)}</Badge>
                <Badge variant={CROWD_VARIANT[crowd]}>{t('crowd.badge', { level: t(`crowd.${crowd}`) })}</Badge>
                {/* The reminder to check the EPA is at the top of the page: a card only repeats a caution. */}
                {waterQuality === 'post_rain_caution' && <WaterBadge status={waterQuality} />}
                <Badge variant="secondary">{t('beach.faces', { dir: t(`compassShort.${facingDirection}`) })}</Badge>
                <Badge variant="secondary">{t(`tiers.${popularityTier}`)}</Badge>
            </div>
            {verdict && verdict.reasons.length > 0 && (
                <p className="mt-2 text-caption text-muted-foreground">
                    {t('verdict.because', { reasons: verdict.reasons.map((reason) => t(`verdict.reasons.${reason}`)).join(', ') })}
                </p>
            )}

            {conditions.status === 'ok' ? <Facts outlook={outlook} /> : (
                <div className="mt-3 flex flex-wrap items-center gap-3 rounded-input border border-dashed border-border px-3 py-2">
                    <p className="min-w-[12rem] flex-1 text-caption text-muted-foreground">{t(`facts.${conditions.status}`)}</p>
                    {conditions.status === 'no_coordinates' && onLocate && (
                        <Button variant="secondary" className="h-11 md:h-11" onClick={onLocate}><MapPin className="mr-2 h-4 w-4" />{t('lookup.locate')}</Button>
                    )}
                </div>
            )}

            {children}
            <p className="mt-2 text-caption text-muted-foreground">
                {quietWindow.anyTime || quietWindow.beforeHour === null || quietWindow.afterHour === null
                    ? t('beach.quietAnyTime')
                    : t('beach.quietWindow', { before: hourOf(quietWindow.beforeHour), after: hourOf(quietWindow.afterHour) })}
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
                <a href={outlook.epaUrl} target="_blank" rel="noopener noreferrer" className={beachLinkClass}>
                    {t('beach.epa')} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                <a href={outlook.mapsUrl} target="_blank" rel="noopener noreferrer" className={beachLinkClass}>
                    {t('beach.maps')} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
                {ownLink && (
                    <a href={ownLink} target="_blank" rel="noopener noreferrer" className={beachLinkClass}>
                        {t('beach.link')} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                )}
                {epaSite && <span className="text-micro text-muted-foreground">{t('beach.epaSite', { site: epaSite })}</span>}
            </div>
        </>
    );
};

export default BeachOutlookDetails;
