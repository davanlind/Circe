import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUp, Check, Compass, Droplets, Loader2, Plus, RefreshCw, Sun, Thermometer, Wind } from 'lucide-react';
import { Button, Card, CardContent, CardHeader, CardTitle, useToast } from '../ui';
import { Emblem } from '../ui/Emblem';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import { formatNumber, formatTime, intlLocale } from '../../i18n/format';
import { useWebSocketUpdates } from '../../hooks/useWebSocketUpdates';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { formatTemperature } from '../../lib/units';
import {
    formatWind,
    longDay,
    relativeDay,
    whenOf,
    windWords,
    type BeachDayAssessment,
    type BeachDayOverview,
    type FavouriteBeach,
    type FavouriteBeachInput,
} from '../../lib/spells';
import { Segmented } from '../app/SettingsControls';
import { BeachCard } from './BeachCard';
import { BeachForm } from './BeachForm';
import { WaterBadge } from './BeachOutlookDetails';
import { BeachSuggestions } from './BeachSuggestions';

/**
 * The Beaches section: the Favourite Beaches with the real conditions at each
 * (today as it is now, or the next good beach day), ranked by their own wind,
 * then the AI Suggested Beaches for the same day, and last the week ahead and
 * the criteria. Conditions are read again every 15 minutes while the page is
 * open, or at once with Refresh Conditions.
 */

const RELOAD_MS = 15 * 60_000;

const shortDay = (day: string): string =>
    new Intl.DateTimeFormat(intlLocale(), { weekday: 'short' }).format(new Date(`${day}T12:00:00`));

/** The facts of a day at home, in the household's units. */
const DayFacts: React.FC<{ assessment: BeachDayAssessment }> = ({ assessment }) => {
    const { t } = useTranslation('spells');
    const units = useUnits();
    const { day } = assessment;
    const item = 'inline-flex items-center gap-1.5 rounded-pill border border-border bg-surface-2/40 px-3 py-1.5 text-caption text-foreground';
    return (
        <div className="flex flex-wrap gap-2">
            <span className={item}><Thermometer className="h-4 w-4 text-hearth" aria-hidden="true" />{formatTemperature(day.tempMaxC, units, true)}</span>
            <span className={item}><Droplets className="h-4 w-4 text-hearth" aria-hidden="true" />{t('beach.rainChance', { chance: day.rainChancePct })}</span>
            <span className={item}>
                {day.windDirectionDeg !== null && (
                    // The arrow points where the wind blows to.
                    <ArrowUp className="h-4 w-4 text-hearth" style={{ transform: `rotate(${day.windDirectionDeg + 180}deg)` }} aria-hidden="true" />
                )}
                {day.windDirectionDeg === null && <Wind className="h-4 w-4 text-hearth" aria-hidden="true" />}
                {windWords({ windKmh: day.windMaxKmh, windDirectionDeg: day.windDirectionDeg }, t, units)}
            </span>
            {day.uvIndexMax !== null && (
                <span className={item}><Sun className="h-4 w-4 text-hearth" aria-hidden="true" />{t('beach.uv', { uv: formatNumber(Math.round(day.uvIndexMax)) })}</span>
            )}
        </div>
    );
};

export const BeachDayPanel: React.FC<{ canEditRules: boolean; onCastBeachSpell: () => void; onTuneCriteria: () => void }> = ({
    canEditRules, onCastBeachSpell, onTuneCriteria,
}) => {
    const { t } = useTranslation('spells');
    const units = useUnits();
    const { showToast } = useToast();
    const [overview, setOverview] = useState<BeachDayOverview | null>(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    /** Null until somebody chooses: Circe shows the day that is still worth going. */
    const [chosen, setChosen] = useState<'today' | 'next' | null>(null);
    const [editing, setEditing] = useState<FavouriteBeach | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    // Only the last request counts: a slow one must not put old conditions back.
    const asked = useRef(0);

    const load = useCallback(async (refresh = false) => {
        asked.current += 1;
        const turn = asked.current;
        try {
            const res = await api.get<{ success: boolean; data: BeachDayOverview }>(`/api/spells/beach-day${refresh ? '?refresh=1' : ''}`);
            if (res.success && turn === asked.current) setOverview(res.data);
            return true;
        } catch {
            // What is on screen says when it was read: better than nothing.
            return false;
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
        const id = window.setInterval(() => void load(), RELOAD_MS);
        return () => window.clearInterval(id);
    }, [load]);
    useWebSocketUpdates('spells', () => void load());

    const refresh = async () => {
        setRefreshing(true);
        if (!(await load(true))) showToast({ title: t('beach.refreshError') });
        setRefreshing(false);
    };

    const saveBeach = async (input: FavouriteBeachInput): Promise<boolean> => {
        try {
            if (editing) await api.put(`/api/spells/beaches/${editing.id}`, input);
            else await api.post('/api/spells/beaches', input);
            showToast({ title: t('beach.saved') });
            await load();
            return true;
        } catch {
            showToast({ title: t('beach.saveError') });
            return false;
        }
    };

    const removeBeach = async (beach: FavouriteBeach) => {
        if (!window.confirm(t('beach.deleteConfirm', { name: beach.name }))) return;
        try {
            await api.delete(`/api/spells/beaches/${beach.id}`);
            await load();
        } catch {
            showToast({ title: t('beach.saveError') });
        }
    };

    const openForm = (beach: FavouriteBeach | null) => {
        setEditing(beach);
        setFormOpen(true);
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center py-16 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" aria-label={t('loading')} />
            </div>
        );
    }
    if (!overview) {
        return (
            <Card hover={false}>
                <CardContent className="flex flex-col items-center gap-4 pb-8 pt-8 text-center">
                    <p className="text-body text-muted-foreground">{t('beach.refreshError')}</p>
                    <Button variant="secondary" className="h-11 md:h-11" onClick={() => void refresh()} disabled={refreshing}>
                        <RefreshCw className={cn('mr-2 h-4 w-4', refreshing && 'animate-spin')} />{t('beach.refresh')}
                    </Button>
                </CardContent>
            </Card>
        );
    }

    const { criteria, nextDay, days, next, today, todayIsOver, ruleId } = overview;
    // Today while it can still be one, else the next good day.
    const view: 'today' | 'next' = !next ? 'today' : chosen ?? (todayIsOver ? 'next' : 'today');
    const ranking = view === 'next' && next ? next : today;
    const { assessment, beaches } = ranking;
    const nearest = !nextDay && days.length > 0 ? [...days].sort((a, b) => a.reasons.length - b.reasons.length)[0] : null;
    const summary = view === 'next' ? nextDay : today.assessment;

    return (
        <div className="space-y-6">
            {/* The day in question, at home */}
            <Card hover={false}>
                <CardContent className="pt-5 md:pt-6">
                    <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-5">
                        <span className="section-tile hidden h-20 w-20 shrink-0 items-center justify-center rounded-[1.4rem] sm:flex">
                            <Emblem name="sunOverWaves" className="icon-glow h-12 w-12" />
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                                {view === 'next' ? t('beach.next') : t('beach.todayTitle')}
                            </p>
                            {summary ? (
                                <>
                                    <h2 className="mt-1 font-serif text-[clamp(1.6rem,3.4vw,2.4rem)] font-semibold leading-tight text-glow-hearth text-foreground">
                                        {longDay(summary.day.date)}
                                    </h2>
                                    <p className="mb-3 text-caption text-muted-foreground">
                                        {view === 'next' ? relativeDay(summary.day.date)
                                            : summary.matches ? t(todayIsOver ? 'beach.todayIsOver' : 'beach.goodDay')
                                                : summary.reasons.map((reason) => t(`beach.reasons.${reason}`)).join(', ')}
                                    </p>
                                    <DayFacts assessment={summary} />
                                    <WaterBadge status={summary.waterQuality} className="mt-3" />
                                </>
                            ) : <p className="mt-1 text-body text-muted-foreground">{t('beach.forecastUnavailable')}</p>}
                        </div>
                        <div className="flex flex-col gap-2 md:w-[17rem]">
                            {next && (
                                <Segmented
                                    label={t('beach.showDay')}
                                    value={view}
                                    onChange={setChosen}
                                    className="[&>button]:min-h-[44px]"
                                    options={[
                                        { value: 'today', label: t('beach.today') },
                                        { value: 'next', label: t('beach.nextShort') },
                                    ]}
                                />
                            )}
                            {/* Beside the favourites on a wide screen, far below them on the others. */}
                            <Button
                                variant="ghost"
                                className="h-11 md:h-11 xl:hidden"
                                onClick={() => document.getElementById('ai-beaches')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                            >
                                <Compass className="mr-2 h-4 w-4 text-hearth" />{t('suggest.title')}
                            </Button>
                            {overview.forecastStatus === 'ok' && !nextDay && (
                                <div className="text-caption text-muted-foreground">
                                    <p className="font-medium text-foreground">{t('beach.none', { count: days.length })}</p>
                                    {nearest && (
                                        <p>
                                            {t('beach.noneHint', {
                                                when: whenOf(nearest.day.date, t),
                                                reasons: nearest.reasons.map((reason) => t(`beach.reasons.${reason}`)).join(', '),
                                            })}
                                        </p>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </CardContent>
            </Card>

            <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                {/* The family's beaches, each with its own weather and sea */}
                <Card hover={false}>
                    <CardHeader>
                        <CardTitle className="flex flex-wrap items-center gap-x-2 gap-y-1 font-serif">
                            <Emblem name="sunOverWaves" className="icon-glow h-6 w-6" />{t('beach.favourites')}
                            <span className="rounded-pill border border-hearth/50 px-2.5 py-0.5 font-sans text-micro font-semibold text-hearth">
                                {view === 'today' ? t('beach.live') : t('beach.forecastFor', { when: assessment ? whenOf(assessment.day.date, t) : '' })}
                            </span>
                        </CardTitle>
                        <p className="mt-1 text-caption text-muted-foreground">{t('beach.rankedHint')}</p>
                        <div className="mt-4 flex flex-wrap items-center gap-2">
                            <Button className="h-11 md:h-11" onClick={() => openForm(null)}>
                                <Plus className="mr-2 h-4 w-4" />{t('beach.add')}
                            </Button>
                            <Button variant="secondary" className="h-11 md:h-11" onClick={() => void refresh()} disabled={refreshing}>
                                <RefreshCw className={cn('mr-2 h-4 w-4', refreshing && 'animate-spin')} />{t('beach.refresh')}
                            </Button>
                            {overview.conditionsFetchedAt && (
                                <span className="text-micro text-muted-foreground">{t('beach.readAt', { time: formatTime(overview.conditionsFetchedAt) })}</span>
                            )}
                        </div>
                    </CardHeader>
                    <CardContent>
                        {beaches.length === 0 ? (
                            <p className="py-6 text-center text-body text-muted-foreground">{t('beach.empty')}</p>
                        ) : (
                            <ol className="space-y-3">
                                {beaches.map((ranked, index) => (
                                    <BeachCard
                                        key={ranked.beach.id}
                                        ranked={ranked}
                                        rank={index + 1}
                                        onEdit={() => openForm(ranked.beach)}
                                        onDelete={() => void removeBeach(ranked.beach)}
                                    />
                                ))}
                            </ol>
                        )}
                        <p className="mt-4 text-micro text-muted-foreground">
                            <a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer" className="hover:underline">{t('beach.credit')}</a>
                        </p>
                    </CardContent>
                </Card>

                <BeachSuggestions date={assessment?.day.date ?? null} favourites={beaches.map(({ beach }) => beach.name)} onSaved={async () => { await load(); }} />
            </div>

            {/* The week at a glance, the criteria, and where to change them */}
            {days.length > 0 && (
                <Card hover={false}>
                    <CardContent className="pt-5 md:pt-6">
                        <p className="mb-3 text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t('beach.week')}</p>
                        <ol className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                            {days.map((entry) => (
                                <li
                                    key={entry.day.date}
                                    title={entry.matches ? t('beach.goodDay') : entry.reasons.map((reason) => t(`beach.reasons.${reason}`)).join(', ')}
                                    className={cn(
                                        'flex flex-col items-center gap-1 rounded-input border px-1 py-2 text-center',
                                        entry.matches ? 'border-hearth/50 bg-hearth/10' : 'border-border bg-surface-2/30',
                                    )}
                                >
                                    <span className="text-micro uppercase tracking-wide text-muted-foreground">{shortDay(entry.day.date)}</span>
                                    <span className="font-serif text-body font-semibold tabular-nums text-foreground">{formatTemperature(entry.day.tempMaxC, units)}</span>
                                    <span className="text-micro tabular-nums text-muted-foreground">{entry.day.rainChancePct}%</span>
                                    <span className="text-micro tabular-nums text-muted-foreground">{formatWind(entry.day.windMaxKmh, units)}</span>
                                    {entry.matches
                                        ? <Check className="h-4 w-4 text-hearth" aria-label={t('beach.goodDay')} />
                                        : <span className="h-4 text-micro text-muted-foreground">·</span>}
                                </li>
                            ))}
                        </ol>

                        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4">
                            <p className="min-w-[14rem] flex-1 text-caption text-muted-foreground">
                                {t('beach.criteria', {
                                    min: formatTemperature(criteria.minTempC, units),
                                    max: formatTemperature(criteria.maxTempC, units),
                                    rain: criteria.maxRainChancePct,
                                    wind: formatWind(criteria.maxWindKmh, units),
                                    days: t(`daysPref.${criteria.days}`),
                                })}
                            </p>
                            {ruleId ? (
                                <Button variant="ghost" className="h-11 md:h-11" onClick={onTuneCriteria}>{t('beach.editCriteria')}</Button>
                            ) : canEditRules ? (
                                <Button className="h-11 md:h-11" onClick={onCastBeachSpell}>
                                    <Plus className="mr-2 h-4 w-4" />{t('beach.castSpell')}
                                </Button>
                            ) : null}
                        </div>
                        {!ruleId && <p className="mt-2 text-micro text-muted-foreground">{t('beach.castSpellHint')}</p>}
                    </CardContent>
                </Card>
            )}

            <BeachForm open={formOpen} beach={editing} onClose={() => setFormOpen(false)} onSave={saveBeach} />
        </div>
    );
};

export default BeachDayPanel;
