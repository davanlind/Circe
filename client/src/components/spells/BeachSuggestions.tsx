import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bookmark, Check, Compass, Loader2, MapPin } from 'lucide-react';
import { Button, Card, CardContent, CardHeader, CardTitle, useToast } from '../ui';
import { api } from '../../lib/api';
import { lookupBeach, whenOf, type BeachSuggestion, type BeachSuggestionsResult } from '../../lib/spells';
import { BeachOutlookDetails } from './BeachOutlookDetails';

/** Gemini's pin for a beach is near enough for the weather; the map's is better, when it is the same place. */
const bestPin = async (suggestion: BeachSuggestion): Promise<{ latitude: number; longitude: number }> => {
    const { latitude, longitude } = suggestion;
    try {
        const { matches } = await lookupBeach(suggestion.name, suggestion.region);
        const near = matches.find((match) => match.exact
            && Math.hypot((match.longitude - longitude) * Math.cos((latitude * Math.PI) / 180), match.latitude - latitude) * 111.2 < 15);
        if (near) return { latitude: near.latitude, longitude: near.longitude };
    } catch {
        // Saved where it was suggested.
    }
    return { latitude, longitude };
};

/**
 * AI Suggested Beaches: three or four beaches the family has not saved, from a
 * few words or from nothing at all, each with its real conditions on the day
 * shown above. Without Gemini they come from Circe's own list.
 */
export const BeachSuggestions: React.FC<{ date: string | null; favourites: readonly string[]; onSaved: () => Promise<void> }> = ({ date, favourites, onSaved }) => {
    const { t, i18n } = useTranslation('spells');
    const { showToast } = useToast();
    const [vibe, setVibe] = useState('');
    const [result, setResult] = useState<BeachSuggestionsResult | null>(null);
    const [asking, setAsking] = useState(false);
    const [failed, setFailed] = useState(false);
    const [saving, setSaving] = useState<string | null>(null);

    const ask = async (event: React.FormEvent) => {
        event.preventDefault();
        setAsking(true);
        setFailed(false);
        try {
            const res = await api.post<{ success: boolean; data: BeachSuggestionsResult }>('/api/spells/beaches/suggest', {
                ...(vibe.trim() ? { vibe: vibe.trim() } : {}),
                ...(date ? { date } : {}),
                language: i18n.language,
            });
            setResult(res.data);
        } catch {
            setFailed(true);
        } finally {
            setAsking(false);
        }
    };

    const save = async (suggestion: BeachSuggestion) => {
        setSaving(suggestion.name);
        try {
            const pin = await bestPin(suggestion);
            await api.post('/api/spells/beaches', {
                name: suggestion.name,
                region: suggestion.region || null,
                facingDirection: suggestion.facingDirection,
                popularityTier: suggestion.popularityTier,
                vibeNotes: suggestion.vibeNotes || null,
                ...pin,
            });
            showToast({ title: t('suggest.savedOne', { name: suggestion.name }) });
            await onSaved();
        } catch {
            showToast({ title: t('beach.saveError') });
        } finally {
            setSaving(null);
        }
    };

    return (
        <Card hover={false} id="ai-beaches" className="scroll-mt-24">
            <CardHeader>
                <CardTitle className="flex items-center gap-2 font-serif">
                    <Compass className="icon-glow h-5 w-5 shrink-0 text-hearth" aria-hidden="true" />{t('suggest.title')}
                </CardTitle>
                <p className="mt-1 text-caption text-muted-foreground">{t('suggest.hint')}</p>
            </CardHeader>
            <CardContent>
                <form onSubmit={(event) => void ask(event)} className="flex flex-col gap-2 sm:flex-row">
                    <input
                        value={vibe}
                        maxLength={200}
                        aria-label={t('suggest.vibe')}
                        placeholder={t('suggest.vibePlaceholder')}
                        onChange={(event) => setVibe(event.target.value)}
                        className="input-nexus h-11 min-w-0 flex-1 text-[16px]"
                    />
                    <Button type="submit" className="btn-circe-gold h-11 shrink-0 md:h-11" disabled={asking}>
                        {asking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Compass className="mr-2 h-4 w-4" />}
                        {asking ? t('suggest.loading') : t('suggest.button')}
                    </Button>
                </form>
                {failed && <p role="alert" className="mt-3 text-caption text-destructive">{t('suggest.error')}</p>}

                {result && (
                    <div aria-live="polite">
                        <p className="mt-3 text-caption text-muted-foreground">
                            {result.source === 'ai' ? t('suggest.ai') : t(`suggest.status.${result.aiStatus}`)}
                            {result.date && <> {t('suggest.conditionsFor', { when: whenOf(result.date, t) })}</>}
                        </p>
                        {result.suggestions.length === 0 && <p className="mt-3 text-body text-muted-foreground">{t('suggest.none')}</p>}
                        <ul className="mt-3 space-y-3">
                            {result.suggestions.map((suggestion) => {
                                const done = favourites.includes(suggestion.name);
                                return (
                                    <li key={suggestion.name} className="rounded-[1.1rem] border border-border bg-surface-2/30 p-4">
                                        <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
                                            <div className="min-w-[9rem] flex-1">
                                                <h3 className="font-serif text-body font-semibold text-foreground">{suggestion.name}</h3>
                                                {suggestion.region && (
                                                    <p className="flex items-center gap-1 text-caption text-muted-foreground">
                                                        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />{suggestion.region}
                                                    </p>
                                                )}
                                            </div>
                                            <Button
                                                variant={done ? 'ghost' : 'secondary'}
                                                className="h-11 md:h-11"
                                                disabled={done || saving !== null}
                                                onClick={() => void save(suggestion)}
                                            >
                                                {done ? <Check className="mr-2 h-4 w-4" />
                                                    : saving === suggestion.name ? <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                                        : <Bookmark className="mr-2 h-4 w-4" />}
                                                {done ? t('suggest.saved') : t('suggest.save')}
                                            </Button>
                                        </div>
                                        <p className="mb-3 text-caption text-foreground">
                                            {suggestion.reasonKey ? t(`suggest.reasons.${suggestion.reasonKey}`) : suggestion.whyItFits}
                                            {suggestion.vibeNotes && <span className="block italic text-muted-foreground">{suggestion.vibeNotes}</span>}
                                        </p>
                                        <BeachOutlookDetails outlook={suggestion.outlook} facingDirection={suggestion.facingDirection} popularityTier={suggestion.popularityTier} />
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                )}
            </CardContent>
        </Card>
    );
};

export default BeachSuggestions;
