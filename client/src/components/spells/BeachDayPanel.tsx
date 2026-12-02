import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowUp, Bookmark, Check, Droplets, Loader2, Plus, Compass, Sun, Thermometer, Wind } from 'lucide-react';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, useToast } from '../ui';
import { Emblem } from '../ui/Emblem';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import { formatNumber, intlLocale } from '../../i18n/format';
import { useWebSocketUpdates } from '../../hooks/useWebSocketUpdates';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { formatTemperature } from '../../lib/units';
import {
    SHELTER_TONE,
    formatWind,
    longDay,
    relativeDay,
    whenOf,
    windWords,
    type BeachDayAssessment,
    type BeachDayOverview,
    type BeachSuggestion,
    type BeachSuggestionsResult,
    type FavouriteBeach,
    type FavouriteBeachInput,
} from '../../lib/spells';
import { BeachCard, WaterBadge } from './BeachCard';
import { BeachForm } from './BeachForm';

/**
 * The Beach Day panel: the next good beach day for the family's criteria, the
 * week at a glance, the Favourite Beaches ranked for that day (sheltered from
 * the wind first, then the quietest), the water-quality badge and, on demand,
 * "Beaches You Might Like" from Gemini (or Circe's own list without a key).
 */

const shortDay = (day: string): string =>
    new Intl.DateTimeFormat(intlLocale(), { weekday: 'short' }).format(new Date(`${day}T12:00:00`));

/** The facts of a day, in the household's units. */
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
    const { t, i18n } = useTranslation('spells');
    const units = useUnits();
    const { showToast } = useToast();
    const [overview, setOverview] = useState<BeachDayOverview | null>(null);
    const [loading, setLoading] = useState(true);
    const [editing, setEditing] = useState<FavouriteBeach | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [prefill, setPrefill] = useState<FavouriteBeachInput | null>(null);
    const [suggesting, setSuggesting] = useState(false);
    const [suggestions, setSuggestions] = useState<BeachSuggestionsResult | null>(null);
    const [saved, setSaved] = useState<string[]>([]);

    const load = useCallback(async () => {
        try {
            const res = await api.get<{ success: boolean; data: BeachDayOverview }>('/api/spells/beach-day');
            if (res.success) setOverview(res.data);
        } catch {
            setOverview(null);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void load(); }, [load]);
    useWebSocketUpdates('spells', () => void load());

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

    const suggest = async () => {
        setSuggesting(true);
        try {
            const res = await api.post<{ success: boolean; data: BeachSuggestionsResult }>('/api/spells/beaches/suggest', { language: i18n.language });
            setSuggestions(res.data);
            setSaved([]);
        } catch {
            showToast({ title: t('suggest.error') });
        } finally {
            setSuggesting(false);
        }
    };

    const saveSuggestion = async (suggestion: BeachSuggestion) => {
        try {
            await api.post('/api/spells/beaches', {
                name: suggestion.name,
                region: suggestion.region || null,
                facingDirection: suggestion.facingDirection,
                popularityTier: suggestion.popularityTier,
                vibeNotes: suggestion.vibeNotes || null,
            });
            setSaved((list) => [...list, suggestion.name]);
            showToast({ title: t('suggest.savedOne', { name: suggestion.name }) });
            await load();
        } catch {
            showToast({ title: t('beach.saveError') });
        }
    };

    const openForm = (beach: FavouriteBeach | null, initial: FavouriteBeachInput | null = null) => {
        setEditing(beach);
        setPrefill(initial);
        setFormOpen(true);
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center py-16 text-muted-foreground">
                <Loader2 className="h-6 w-6 animate-spin" aria-label={t('loading')} />
            </div>
        );
    }

    const criteria = overview?.criteria;
    const next = overview?.nextDay ?? null;
    const rankedFor = overview?.rankedFor ?? null;
    const days = overview?.days ?? [];
    const nearest = !next && days.length > 0 ? [...days].sort((a, b) => a.reasons.length - b.reasons.length)[0] : null;
    const beaches = overview?.beaches ?? [];

    return (
        <div className="space-y-6">
            {/* The next good beach day */}
            <Card hover={false}>
                <CardContent className="pt-5 md:pt-6">
                    <div className="flex flex-col gap-5 md:flex-row md:items-center">
                        <span className="section-tile flex h-20 w-20 shrink-0 items-center justify-center rounded-[1.4rem]">
                            <Emblem name="sunOverWaves" className="icon-glow h-12 w-12" />
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t('beach.next')}</p>
                            {overview?.forecastStatus !== 'ok' ? (
                                <p className="mt-1 text-body text-muted-foreground">{t('beach.forecastUnavailable')}</p>
                            ) : next ? (
                                <>
                                    <h2 className="mt-1 font-serif text-[clamp(1.6rem,3.4vw,2.4rem)] font-semibold leading-tight text-glow-hearth text-foreground">
                                        {longDay(next.day.date)}
                                    </h2>
                                    <p className="mb-3 text-caption text-muted-foreground">{relativeDay(next.day.date)}</p>
                                    <DayFacts assessment={next} />
                                </>
                            ) : (
                                <>
                                    <h2 className="mt-1 font-serif text-h2 font-semibold text-foreground">{t('beach.none', { count: days.length })}</h2>
                                    {nearest && (
                                        <p className="mt-1 text-caption text-muted-foreground">
                                            {t('beach.noneHint', {
                                                when: whenOf(nearest.day.date, t),
                                                reasons: nearest.reasons.map((reason) => t(`beach.reasons.${reason}`)).join(', '),
                                            })}
                                        </p>
                                    )}
                                </>
                            )}
                        </div>
                        {rankedFor && (
                            <div className="md:max-w-[16rem]">
                                <WaterBadge status={rankedFor.waterQuality} />
                                <p className="mt-1.5 text-micro text-muted-foreground">
                                    {t('water.rainBefore', { mm: formatNumber(rankedFor.rainBeforeMm) })}
                                </p>
                            </div>
                        )}
                    </div>

                    {/* The week at a glance */}
                    {days.length > 0 && (
                        <div className="mt-6 border-t border-border pt-4">
                            <p className="mb-3 text-micro font-semibold uppercase tracking-[0.16em] text-muted-foreground">{t('beach.week')}</p>
                            <ol className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                                {days.map((assessment) => (
                                    <li
                                        key={assessment.day.date}
                                        title={assessment.matches ? t('beach.goodDay') : assessment.reasons.map((reason) => t(`beach.reasons.${reason}`)).join(', ')}
                                        className={cn(
                                            'flex flex-col items-center gap-1 rounded-input border px-1 py-2 text-center',
                                            assessment.matches ? 'border-hearth/50 bg-hearth/10' : 'border-border bg-surface-2/30',
                                        )}
                                    >
                                        <span className="text-micro uppercase tracking-wide text-muted-foreground">{shortDay(assessment.day.date)}</span>
                                        <span className="font-serif text-body font-semibold tabular-nums text-foreground">{formatTemperature(assessment.day.tempMaxC, units)}</span>
                                        <span className="text-micro tabular-nums text-muted-foreground">{assessment.day.rainChancePct}%</span>
                                        <span className="text-micro tabular-nums text-muted-foreground">{formatWind(assessment.day.windMaxKmh, units)}</span>
                                        {assessment.matches
                                            ? <Check className="h-4 w-4 text-hearth" aria-label={t('beach.goodDay')} />
                                            : <span className="h-4 text-micro text-muted-foreground">·</span>}
                                    </li>
                                ))}
                            </ol>
                        </div>
                    )}

                    {/* The criteria, and where to change them */}
                    {criteria && (
                        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-border pt-4">
                            <p className="min-w-0 flex-1 text-caption text-muted-foreground">
                                {t('beach.criteria', {
                                    min: formatTemperature(criteria.minTempC, units),
                                    max: formatTemperature(criteria.maxTempC, units),
                                    rain: criteria.maxRainChancePct,
                                    wind: formatWind(criteria.maxWindKmh, units),
                                    days: t(`daysPref.${criteria.days}`),
                                })}
                            </p>
                            {overview?.ruleId ? (
                                <Button variant="ghost" size="sm" onClick={onTuneCriteria}>{t('beach.editCriteria')}</Button>
                            ) : canEditRules ? (
                                <Button size="sm" onClick={onCastBeachSpell}>
                                    <Plus className="mr-2 h-4 w-4" />{t('beach.castSpell')}
                                </Button>
                            ) : null}
                        </div>
                    )}
                    {!overview?.ruleId && <p className="mt-2 text-micro text-muted-foreground">{t('beach.castSpellHint')}</p>}
                </CardContent>
            </Card>

            {/* The family's beaches, ranked for the day */}
            <Card hover={false}>
                <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                        <CardTitle className="font-serif">
                            {rankedFor ? t('beach.rankedFor', { when: whenOf(rankedFor.day.date, t) }) : t('beach.favourites')}
                        </CardTitle>
                        <p className="mt-1 text-caption text-muted-foreground">{t('beach.rankedHint')}</p>
                    </div>
                    <Button variant="secondary" size="sm" onClick={() => openForm(null)}>
                        <Plus className="mr-2 h-4 w-4" />{t('beach.add')}
                    </Button>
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
                                    water={rankedFor?.waterQuality ?? null}
                                    onEdit={() => openForm(ranked.beach)}
                                    onDelete={() => void removeBeach(ranked.beach)}
                                />
                            ))}
                        </ol>
                    )}

                    {/* Beaches You Might Like */}
                    <div className="mt-6 border-t border-border pt-5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <h3 className="font-serif text-body font-semibold text-foreground">{t('suggest.title')}</h3>
                            <Button className="btn-circe-gold" size="sm" onClick={() => void suggest()} disabled={suggesting}>
                                {suggesting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Compass className="mr-2 h-4 w-4" />}
                                {suggesting ? t('suggest.loading') : t('suggest.button')}
                            </Button>
                        </div>
                        {suggestions && (
                            <>
                                <p className="mt-2 text-micro text-muted-foreground">
                                    {suggestions.source === 'ai' ? t('suggest.ai')
                                        : suggestions.aiStatus === 'failed' ? t('suggest.failed')
                                            : `${t('suggest.builtIn')} ${t('suggest.notConfigured')}`}
                                </p>
                                <ul className="mt-3 space-y-3">
                                    {suggestions.suggestions.map((suggestion) => {
                                        const done = saved.includes(suggestion.name);
                                        return (
                                            <li key={suggestion.name} className="rounded-[1.1rem] border border-border bg-surface-2/30 p-4">
                                                <div className="flex flex-wrap items-start gap-3">
                                                    <div className="min-w-0 flex-1">
                                                        <p className="font-serif text-body font-semibold text-foreground">
                                                            {suggestion.name}
                                                            {suggestion.region && <span className="ml-2 font-sans text-caption font-normal text-muted-foreground">{suggestion.region}</span>}
                                                        </p>
                                                        <div className="mt-2 flex flex-wrap gap-1.5">
                                                            <Badge>{t('beach.faces', { dir: t(`compassShort.${suggestion.facingDirection}`) })}</Badge>
                                                            {suggestion.shelter && <Badge className={SHELTER_TONE[suggestion.shelter]}>{t(`shelter.${suggestion.shelter}`)}</Badge>}
                                                            <Badge variant="secondary">{t(`tiers.${suggestion.popularityTier}`)}</Badge>
                                                        </div>
                                                        <p className="mt-2 text-caption text-foreground">
                                                            {suggestion.reasonKey ? t(`suggest.reasons.${suggestion.reasonKey}`) : suggestion.reason}
                                                        </p>
                                                        {suggestion.vibeNotes && <p className="mt-1 text-caption italic text-muted-foreground">{suggestion.vibeNotes}</p>}
                                                    </div>
                                                    <Button
                                                        variant={done ? 'ghost' : 'secondary'}
                                                        size="sm"
                                                        disabled={done}
                                                        onClick={() => void saveSuggestion(suggestion)}
                                                    >
                                                        {done ? <Check className="mr-2 h-4 w-4" /> : <Bookmark className="mr-2 h-4 w-4" />}
                                                        {done ? t('suggest.saved') : t('suggest.save')}
                                                    </Button>
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </>
                        )}
                    </div>
                </CardContent>
            </Card>

            <BeachForm
                open={formOpen}
                beach={editing}
                initial={prefill}
                onClose={() => setFormOpen(false)}
                onSave={saveBeach}
            />
        </div>
    );
};

export default BeachDayPanel;
