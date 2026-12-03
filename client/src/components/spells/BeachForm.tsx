import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { Button, Dialog, Input, Textarea } from '../ui';
import { BEACH_TIERS, isWholeLocation, type CompassPoint, type FavouriteBeach, type FavouriteBeachInput } from '../../lib/spells';
import { Segmented } from '../app/SettingsControls';
import { BeachLocation } from './BeachLocation';
import { CompassRose } from './CompassRose';

/** The way it faces is chosen, never assumed: the whole ranking rests on it. */
type Draft = Omit<FavouriteBeachInput, 'facingDirection'> & { facingDirection: CompassPoint | null };

const blank: Draft = {
    name: '', region: '', facingDirection: null, popularityTier: 'local_favourite', vibeNotes: '', epaSiteSlug: '', customLink: '', latitude: null, longitude: null,
};

/** Add or edit a Favourite Beach, in a sheet: its name, Find Beach for where it is, the way it faces, and the rest. */
export const BeachForm: React.FC<{
    open: boolean;
    beach: FavouriteBeach | null;
    onClose: () => void;
    onSave: (input: FavouriteBeachInput) => Promise<boolean>;
}> = ({ open, beach, onClose, onSave }) => {
    const { t } = useTranslation('spells');
    const [draft, setDraft] = useState<Draft>(blank);
    const [saving, setSaving] = useState(false);
    const [invalid, setInvalid] = useState<'name' | 'location' | 'facing' | 'link' | null>(null);

    useEffect(() => {
        if (!open) return;
        setInvalid(null);
        setDraft(beach ? {
            name: beach.name,
            region: beach.region ?? '',
            facingDirection: beach.facingDirection,
            popularityTier: beach.popularityTier,
            vibeNotes: beach.vibeNotes ?? '',
            epaSiteSlug: beach.epaSiteSlug ?? '',
            customLink: beach.customLink ?? '',
            latitude: beach.latitude,
            longitude: beach.longitude,
        } : blank);
    }, [open, beach]);

    const set = (update: Partial<Draft>) => setDraft((current) => ({ ...current, ...update }));

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        const link = (draft.customLink ?? '').trim();
        const { name, facingDirection, latitude = null, longitude = null } = draft;
        if (!name?.trim()) return setInvalid('name');
        if (!isWholeLocation(latitude, longitude)) return setInvalid('location');
        if (!facingDirection) return setInvalid('facing');
        if (link && !/^https:\/\/\S+$/i.test(link)) return setInvalid('link');
        setInvalid(null);
        setSaving(true);
        const ok = await onSave({
            name: name.trim(),
            region: draft.region?.trim() || null,
            latitude,
            longitude,
            facingDirection,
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
            <form onSubmit={(event) => void submit(event)} className="space-y-5">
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

                <BeachLocation
                    key={beach?.id ?? 'new'}
                    name={draft.name ?? ''}
                    region={draft.region ?? null}
                    latitude={draft.latitude ?? null}
                    longitude={draft.longitude ?? null}
                    well="input-nexus h-11 text-[16px]"
                    disabled={saving}
                    onFound={(match) => set({
                        latitude: match.latitude,
                        longitude: match.longitude,
                        ...(match.exact ? { name: match.name } : {}),
                        ...(match.region ? { region: match.region } : {}),
                        ...(match.facingDirection ? { facingDirection: match.facingDirection } : {}),
                        ...(match.popularityTier ? { popularityTier: match.popularityTier } : {}),
                    })}
                    onCoordinates={(latitude, longitude) => set({ latitude, longitude })}
                />

                <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-start">
                    <div>
                        <p className="mb-1.5 text-caption font-medium text-foreground">{t('form.facing')}</p>
                        <CompassRose value={draft.facingDirection} label={t('form.facing')} onChange={(facingDirection) => set({ facingDirection })} />
                    </div>
                    <p className="text-micro text-muted-foreground sm:pt-7">{t('form.facingHint')}</p>
                </div>

                <div>
                    <p className="mb-1.5 text-caption font-medium text-foreground">{t('form.tier')}</p>
                    <Segmented
                        label={t('form.tier')}
                        value={draft.popularityTier ?? 'local_favourite'}
                        wrap
                        options={BEACH_TIERS.map((value) => ({ value, label: t(`tiers.${value}`) }))}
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

                {invalid && <p role="alert" className="text-caption text-danger">{t(`form.invalid.${invalid}`)}</p>}

                <div className="flex justify-end gap-2 pt-1">
                    <Button type="button" variant="ghost" onClick={onClose}>{t('form.cancel')}</Button>
                    <Button type="submit" disabled={saving}>
                        {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t('form.save')}
                    </Button>
                </div>
            </form>
        </Dialog>
    );
};

export default BeachForm;
