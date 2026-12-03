import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, Loader2, MapPin } from 'lucide-react';
import { Button } from '../ui';
import { cn } from '../../lib/utils';
import { lookupBeach, pinUrl, type BeachLookupMatch } from '../../lib/spells';

/** "-38.19" as typed; a comma for the point is fine. Blank is null, anything else is NaN and never saved. */
const parseCoordinate = (text: string): number | null => {
    const plain = text.trim().replace('−', '-').replace(',', '.');
    return plain === '' ? null : Number(plain);
};

/** "-38.1961, 145.0662", as Google Maps copies it. */
const PAIR = /^\s*([-−]?\d+\.\d+)\s*[,;\s]\s*([-−]?\d+\.\d+)\s*$/;

const CoordinateInput: React.FC<{
    id: string;
    label: string;
    value: number | null;
    limit: number;
    well: string;
    onChange: (value: number | null) => void;
    onPastePair: (latitude: number | null, longitude: number | null) => void;
}> = ({ id, label, value, limit, well, onChange, onPastePair }) => {
    const [draft, setDraft] = useState(value === null ? '' : String(value));
    // Found by the button, or pasted into the other field.
    useEffect(() => {
        setDraft((current) => (Object.is(parseCoordinate(current), value) || Number.isNaN(value) ? current : value === null ? '' : String(value)));
    }, [value]);
    const wrong = value !== null && !(Math.abs(value) <= limit);
    return (
        <label htmlFor={id} className="block min-w-0">
            <span className="mb-1 block text-micro font-medium text-muted-foreground">{label}</span>
            <input
                id={id}
                // A number pad has no minus sign on an iPhone, and Victoria is at -38.
                type="text"
                autoComplete="off"
                value={draft}
                maxLength={40}
                aria-invalid={wrong}
                onChange={(event) => {
                    setDraft(event.target.value);
                    onChange(parseCoordinate(event.target.value));
                }}
                onPaste={(event) => {
                    const pair = PAIR.exec(event.clipboardData.getData('text'));
                    if (!pair) return;
                    event.preventDefault();
                    onPastePair(parseCoordinate(pair[1]), parseCoordinate(pair[2]));
                }}
                className={cn(well, 'w-full tabular-nums', wrong && 'border-destructive')}
            />
        </label>
    );
};

type Search = 'idle' | 'searching' | 'found' | 'approximate' | 'none' | 'error';

/**
 * Where a beach is: "Find Beach" looks its name up once, on a tap and never
 * while typing, and the latitude and longitude stay editable by hand. Used by
 * the beach form and by the beach card of Cast a Spell.
 */
export const BeachLocation: React.FC<{
    name: string;
    region: string | null;
    latitude: number | null;
    longitude: number | null;
    /** The class of the fields: the form's, or the drawer's solid well. */
    well: string;
    disabled?: boolean;
    onFound: (match: BeachLookupMatch) => void;
    onCoordinates: (latitude: number | null, longitude: number | null) => void;
}> = ({ name, region, latitude, longitude, well, disabled, onFound, onCoordinates }) => {
    const { t } = useTranslation('spells');
    const [search, setSearch] = useState<Search>('idle');
    const [matches, setMatches] = useState<BeachLookupMatch[]>([]);
    const id = React.useId();
    // The answer comes seconds later: it goes into the form as it is by then.
    const found = useRef(onFound);
    useEffect(() => { found.current = onFound; });

    const pick = (match: BeachLookupMatch) => {
        setSearch(match.exact ? 'found' : 'approximate');
        found.current(match);
    };

    const find = async () => {
        setSearch('searching');
        setMatches([]);
        try {
            const result = await lookupBeach(name, region);
            setMatches(result.matches);
            if (result.matches.length === 0) setSearch('none');
            else pick(result.matches[0]);
        } catch {
            setSearch('error');
        }
    };

    const pinned = latitude !== null && longitude !== null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Button type="button" variant="secondary" className="h-11 md:h-11" disabled={disabled || search === 'searching' || !name.trim()} onClick={() => void find()}>
                    {search === 'searching' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <MapPin className="mr-2 h-4 w-4" />}
                    {search === 'searching' ? t('lookup.searching') : t('lookup.find')}
                </Button>
                <p role="status" className={cn('min-w-[10rem] flex-1 text-caption', search === 'found' ? 'text-success' : search === 'idle' || search === 'searching' ? 'text-muted-foreground' : 'text-warning')}>
                    {search === 'searching' ? '' : search !== 'idle' ? t(`lookup.${search}`) : pinned ? '' : t('lookup.hint')}
                </p>
            </div>

            {matches.length > 1 && (
                <fieldset disabled={disabled}>
                    <legend className="mb-1.5 text-micro font-medium text-muted-foreground">{t('lookup.several')}</legend>
                    <div className="space-y-1.5">
                        {matches.map((match) => {
                            const chosen = match.latitude === latitude && match.longitude === longitude;
                            return (
                                <button
                                    key={`${match.latitude},${match.longitude}`}
                                    type="button"
                                    aria-pressed={chosen}
                                    onClick={() => pick(match)}
                                    className={cn(
                                        'focus-circe-gold block min-h-[44px] w-full rounded-input border px-3 py-2 text-left text-caption transition-colors',
                                        chosen ? 'border-hearth/60 bg-hearth/10 text-foreground' : 'border-border text-muted-foreground hover:bg-surface-2/60',
                                    )}
                                >
                                    {match.label}
                                </button>
                            );
                        })}
                    </div>
                </fieldset>
            )}

            <fieldset disabled={disabled} className="grid grid-cols-2 gap-3">
                <CoordinateInput id={`${id}-lat`} label={t('lookup.latitude')} value={latitude} limit={90} well={well} onChange={(value) => onCoordinates(value, longitude)} onPastePair={onCoordinates} />
                <CoordinateInput id={`${id}-lon`} label={t('lookup.longitude')} value={longitude} limit={180} well={well} onChange={(value) => onCoordinates(latitude, value)} onPastePair={onCoordinates} />
            </fieldset>
            <p className="flex flex-wrap items-center gap-x-3 text-micro text-muted-foreground">
                {pinned && (
                    <a href={pinUrl(latitude, longitude)} target="_blank" rel="noopener noreferrer" className="focus-circe-gold inline-flex min-h-[2.25rem] items-center gap-1 font-medium text-hearth hover:underline">
                        {t('lookup.checkPin')} <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                )}
                <span>{t('lookup.credit')}</span>
            </p>
        </div>
    );
};

export default BeachLocation;
