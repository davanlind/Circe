import React from 'react';
import { useTranslation } from 'react-i18next';
import type { CastBeachProposal } from '../../lib/castSpell';
import { BEACH_TIERS, type BeachPopularityTier } from '../../lib/spells';
import { cn } from '../../lib/utils';
import { BeachLocation } from '../spells/BeachLocation';
import { CompassRose } from '../spells/CompassRose';
import { Labelled, WELL } from './fields';

/**
 * A favourite beach waiting to be saved: Circe has looked up where it is, and
 * everything can be put right before casting. The way it faces is the person's
 * to pick when neither Circe nor the map knows it.
 */
export const BeachFields: React.FC<{
    beach: CastBeachProposal;
    locked: boolean;
    onChange: (change: Partial<CastBeachProposal>) => void;
}> = ({ beach, locked, onChange }) => {
    const { t } = useTranslation(['castSpell', 'spells']);
    return (
        <fieldset disabled={locked} className="space-y-3 pt-2">
            <Labelled label={t('spells:form.name')}>
                <input value={beach.name} maxLength={120} onChange={(event) => onChange({ name: event.target.value })} className={cn(WELL, 'w-full')} />
            </Labelled>
            <Labelled label={t('spells:form.region')}>
                <input value={beach.region ?? ''} maxLength={120} onChange={(event) => onChange({ region: event.target.value || null })} className={cn(WELL, 'w-full')} />
            </Labelled>

            <p className={cn('text-caption', beach.location === 'exact' ? 'text-muted-foreground' : 'text-warning')}>{t(`card.beach.location.${beach.location}`)}</p>
            <BeachLocation
                name={beach.name}
                region={beach.region}
                latitude={beach.latitude}
                longitude={beach.longitude}
                well={WELL}
                disabled={locked}
                onFound={(match) => onChange({
                    latitude: match.latitude,
                    longitude: match.longitude,
                    location: match.exact ? 'exact' : 'approximate',
                    ...(match.exact ? { name: match.name } : {}),
                    ...(match.region ? { region: match.region } : {}),
                    ...(match.facingDirection ? { facingDirection: match.facingDirection } : {}),
                    ...(match.popularityTier ? { popularityTier: match.popularityTier } : {}),
                })}
                onCoordinates={(latitude, longitude) => onChange({
                    latitude,
                    longitude,
                    location: latitude === null || longitude === null ? 'missing' : 'exact',
                })}
            />

            <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
                <div>
                    <p className="mb-1 text-micro font-medium text-muted-foreground">{t('spells:form.facing')}</p>
                    <CompassRose value={beach.facingDirection} label={t('spells:form.facing')} disabled={locked} onChange={(facingDirection) => onChange({ facingDirection })} />
                </div>
                {beach.facingDirection === null && <p className="min-w-[8rem] flex-1 text-caption text-warning">{t('card.beach.pickFacing')}</p>}
            </div>
            <Labelled label={t('spells:form.tier')}>
                <select value={beach.popularityTier} onChange={(event) => onChange({ popularityTier: event.target.value as BeachPopularityTier })} className={cn(WELL, 'w-full')}>
                    {BEACH_TIERS.map((tier) => <option key={tier} value={tier}>{t(`spells:tiers.${tier}`)}</option>)}
                </select>
            </Labelled>
            <Labelled label={t('spells:form.vibe')}>
                <textarea value={beach.vibeNotes ?? ''} maxLength={500} rows={2} onChange={(event) => onChange({ vibeNotes: event.target.value || null })} className={cn(WELL, 'w-full resize-none py-2')} />
            </Labelled>
        </fieldset>
    );
};

export default BeachFields;
