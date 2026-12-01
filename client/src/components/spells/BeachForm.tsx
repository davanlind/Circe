import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog, Input, Textarea } from '../ui';
import { cn } from '../../lib/utils';
import { type BeachPopularityTier, type CompassPoint, type FavouriteBeach, type FavouriteBeachInput } from '../../lib/spells';
import { Segmented } from '../app/SettingsControls';

// The eight directions laid out like a compass rose: N at the top.
const ROSE: Array<CompassPoint | null> = ['NW', 'N', 'NE', 'W', null, 'E', 'SW', 'S', 'SE'];
const TIERS: readonly BeachPopularityTier[] = ['hidden_gem', 'local_favourite', 'popular_hub'];

const blank: FavouriteBeachInput = {
    name: '', region: '', facingDirection: 'W', popularityTier: 'local_favourite', vibeNotes: '', epaSiteSlug: '', customLink: '',
};

/** Add or edit a Favourite Beach, in a sheet. */
export const BeachForm: React.FC<{
    open: boolean;
    beach: FavouriteBeach | null;
    initial?: FavouriteBeachInput | null;
    onClose: () => void;
    onSave: (input: FavouriteBeachInput) => Promise<boolean>;
}> = ({ open, beach, initial, onClose, onSave }) => {
    const { t } = useTranslation('spells');
    const [draft, setDraft] = useState<FavouriteBeachInput>(blank);
    const [saving, setSaving] = useState(false);
    const [invalid, setInvalid] = useState(false);

    useEffect(() => {
        if (!open) return;
        setInvalid(false);
        setDraft(beach ? {
            name: beach.name,
            region: beach.region ?? '',
            facingDirection: beach.facingDirection,
            popularityTier: beach.popularityTier,
            vibeNotes: beach.vibeNotes ?? '',
            epaSiteSlug: beach.epaSiteSlug ?? '',
            customLink: beach.customLink ?? '',
        } : { ...blank, ...initial });
    }, [open, beach, initial]);

    const set = (update: Partial<FavouriteBeachInput>) => setDraft((current) => ({ ...current, ...update }));

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        const link = (draft.customLink ?? '').trim();
        if (!draft.name?.trim() || (link && !/^https:\/\/\S+$/i.test(link))) {
            setInvalid(true);
            return;
        }
        setSaving(true);
        const ok = await onSave({
            name: draft.name.trim(),
            region: draft.region?.trim() || null,
            facingDirection: draft.facingDirection,
            popularityTier: draft.popularityTier,
            vibeNotes: draft.vibeNotes?.trim() || null,
            epaSiteSlug: draft.epaSiteSlug?.trim() || null,
            customLink: link || null,
        });
        setSaving(false);
        if (ok) onClose();
    };

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => { if (!next) onClose(); }}
            title={beach ? t('form.titleEdit', { name: beach.name }) : t('form.titleAdd')}
        >
            <form onSubmit={(event) => void submit(event)} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Input
                        id="beach-name"
                        label={t('form.name')}
                        value={draft.name ?? ''}
                        maxLength={120}
                        placeholder={t('form.namePlaceholder')}
                        onChange={(event) => set({ name: event.target.value })}
                        required
                    />
                    <Input
                        id="beach-region"
                        label={t('form.region')}
                        value={draft.region ?? ''}
                        maxLength={120}
                        placeholder={t('form.regionPlaceholder')}
                        onChange={(event) => set({ region: event.target.value })}
                    />
                </div>

                <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-start">
                    <div>
                        <p className="mb-1.5 text-caption font-medium text-foreground">{t('form.facing')}</p>
                        <div role="radiogroup" aria-label={t('form.facing')} className="grid w-[9.5rem] grid-cols-3 gap-1">
                            {ROSE.map((point, index) => (point ? (
                                <button
                                    key={point}
                                    type="button"
                                    role="radio"
                                    aria-checked={draft.facingDirection === point}
                                    onClick={() => set({ facingDirection: point })}
                                    className={cn(
                                        'h-10 rounded-input border text-caption font-semibold transition-colors focus-circe-gold',
                                        draft.facingDirection === point
                                            ? 'border-hearth/60 bg-hearth/15 text-hearth'
                                            : 'border-border text-muted-foreground hover:bg-surface-2/60',
                                    )}
                                >
                                    {t(`compassShort.${point}`)}
                                </button>
                            ) : (
                                <span key={`centre-${index}`} className="flex h-10 items-center justify-center text-micro text-muted-foreground" aria-hidden="true">·</span>
                            )))}
                        </div>
                    </div>
                    <p className="text-micro text-muted-foreground sm:pt-7">{t('form.facingHint')}</p>
                </div>

                <div>
                    <p className="mb-1.5 text-caption font-medium text-foreground">{t('form.tier')}</p>
                    <Segmented
                        label={t('form.tier')}
                        value={draft.popularityTier ?? 'local_favourite'}
                        wrap
                        options={TIERS.map((value) => ({ value, label: t(`tiers.${value}`) }))}
                        onChange={(popularityTier) => set({ popularityTier })}
                    />
                </div>

                <Textarea
                    label={t('form.vibe')}
                    value={draft.vibeNotes ?? ''}
                    maxLength={500}
                    placeholder={t('form.vibePlaceholder')}
                    className="min-h-[72px]"
                    onChange={(event) => set({ vibeNotes: event.target.value })}
                />

                <div className="grid gap-4 sm:grid-cols-2">
                    <Input
                        id="beach-epa"
                        label={t('form.epaSite')}
                        value={draft.epaSiteSlug ?? ''}
                        maxLength={120}
                        placeholder={t('form.epaSitePlaceholder')}
                        onChange={(event) => set({ epaSiteSlug: event.target.value })}
                    />
                    <Input
                        id="beach-link"
                        label={t('form.link')}
                        type="url"
                        inputMode="url"
                        value={draft.customLink ?? ''}
                        maxLength={500}
                        placeholder="https://"
                        onChange={(event) => set({ customLink: event.target.value })}
                    />
                </div>
                <p className="text-micro text-muted-foreground">{t('form.linkHint')}</p>

                {invalid && <p className="text-caption text-danger">{t('form.invalid')}</p>}

                <div className="flex justify-end gap-2 pt-1">
                    <Button type="button" variant="ghost" onClick={onClose}>{t('form.cancel')}</Button>
                    <Button type="submit" disabled={saving}>{t('form.save')}</Button>
                </div>
            </form>
        </Dialog>
    );
};

export default BeachForm;
