import React from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Archive, Package, PackagePlus, Refrigerator, Snowflake, Sparkles } from 'lucide-react';
import type { HouseholdUnits, ReceiptPantryLocation, ReceiptUnit } from '@openfamily/shared';
import { DatePicker } from '../ui';
import { cn } from '../../lib/utils';
import { formatNumber } from '../../i18n/format';
import { formatKitchenQuantity } from '../../lib/units';
import {
    RECEIPT_CATEGORIES,
    RECEIPT_UNITS,
    STAGING_LOCATIONS,
    chosenMatch,
    convertForRow,
    parseQuantity,
    type StagedRow,
} from './stagingModel';

// One staged receipt row: include it or not, correct its name, quantity,
// unit, use-by date, category and place, and choose between adding it to what
// is already in the pantry or a new pantry item. A plain fill inside the glass
// sheet; a row Circe is unsure of is edged in warm amber.

const LOCATION_ICONS: Record<ReceiptPantryLocation, typeof Archive> = {
    fridge: Refrigerator,
    freezer: Snowflake,
    cupboard: Archive,
    other: Package,
};

interface StagedItemRowProps {
    row: StagedRow;
    /** Draws the row edged for review. */
    flagged: boolean;
    /** The rows' sum is off by about this row's amount. */
    suspect: boolean;
    money: (amount: number) => string;
    units: HouseholdUnits;
    onChange: (change: Partial<StagedRow>) => void;
}

const NOTED_FLAGS = ['line_math', 'price_missing', 'price_computed', 'name_from_raw', 'quantity_assumed', 'category_assumed', 'shelf_life_assumed'] as const;

export const StagedItemRow: React.FC<StagedItemRowProps> = ({ row, flagged, suspect, money, units, onChange }) => {
    const { t } = useTranslation(['receiptScanner', 'pantry']);
    const { source } = row;
    const quantity = parseQuantity(row.quantity);
    const matches = source.pantryMatches;
    const match = chosenMatch(row);
    const best = matches[0] ?? null;
    const notes = source.flags.filter((flag) => (NOTED_FLAGS as readonly string[]).includes(flag));
    const lineTotal = source.lineTotal;
    const imperialHint = units.kitchen === 'imperial' && quantity !== null && row.unit !== 'each'
        ? formatKitchenQuantity(quantity, row.unit, units)
        : null;

    const choose = (action: 'create' | 'increment', pantryItemId: string | null = null) =>
        onChange({ action, pantryItemId, conflict: null });

    const incrementPreview = (() => {
        if (!match || quantity === null) return null;
        const add = convertForRow(quantity, row.unit, match.unit);
        if (add === null) return null;
        const before = match.quantity !== null && match.quantity > 0 ? match.quantity : 0;
        const show = (value: number) => formatKitchenQuantity(Math.round(value * 100) / 100, match.unit, units);
        return t('receiptScanner:match.after', { from: show(before), to: show(before + add) });
    })();

    const inputId = `receipt-row-${row.id}`;

    return (
        <li
            className={cn(
                'rounded-input border border-border px-3 py-3 transition-opacity',
                row.include ? 'bg-surface-2/40' : 'bg-transparent opacity-75',
                flagged && 'receipt-row-check',
            )}
        >
            <div className="flex items-start gap-3">
                <input
                    type="checkbox"
                    className="mt-3 h-5 w-5 shrink-0 accent-[rgb(var(--primary))]"
                    checked={row.include}
                    onChange={(event) => onChange({ include: event.target.checked })}
                    aria-label={t('receiptScanner:row.include', { name: row.name || source.rawName })}
                />
                <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex items-center gap-2">
                        <input
                            id={`${inputId}-name`}
                            className="input-nexus min-w-0 flex-1 text-body"
                            value={row.name}
                            onChange={(event) => onChange({ name: event.target.value })}
                            maxLength={255}
                            aria-label={t('receiptScanner:row.name')}
                        />
                        {lineTotal !== null && (
                            <span className={cn('shrink-0 font-serif text-caption tabular-nums', lineTotal < 0 ? 'text-success' : 'text-foreground')}>
                                {money(lineTotal)}
                            </span>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {source.rawName && source.rawName !== row.name && (
                            <span className="truncate text-micro text-muted-foreground">{t('receiptScanner:row.printed', { raw: source.rawName })}</span>
                        )}
                        {source.confidence === 'low' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2 py-0.5 text-micro font-medium text-warning">
                                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                {t('receiptScanner:row.lowConfidence')}
                            </span>
                        )}
                        {source.confidence === 'medium' && notes.length > 0 && (
                            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-micro text-muted-foreground">{t('receiptScanner:row.mediumConfidence')}</span>
                        )}
                        {suspect && (
                            <span className="rounded-full bg-warning/15 px-2 py-0.5 text-micro font-medium text-warning">{t('receiptScanner:reconcile.suspect')}</span>
                        )}
                        {!source.isPantryItem && (
                            <span className="rounded-full bg-surface-2 px-2 py-0.5 text-micro text-muted-foreground">{t(`receiptScanner:categories.${row.category}`)}</span>
                        )}
                    </div>

                    {notes.length > 0 && (
                        <p className="text-micro text-muted-foreground">
                            {notes.map((flag) => t(`receiptScanner:flags.${flag}`)).join(' · ')}
                        </p>
                    )}
                    {row.conflict && (
                        <p className="text-micro font-medium text-warning" role="status">{t(`receiptScanner:conflicts.${row.conflict}`)}</p>
                    )}

                    {row.include && (
                        <div className="space-y-2.5 pt-1">
                            <div className="grid grid-cols-[minmax(0,4.5rem)_minmax(0,5rem)_minmax(0,1fr)] items-end gap-2 sm:grid-cols-[5.5rem_5.5rem_auto]">
                                <div>
                                    <label className="mb-1 block text-micro text-muted-foreground" htmlFor={`${inputId}-qty`}>{t('receiptScanner:row.quantity')}</label>
                                    <input
                                        id={`${inputId}-qty`}
                                        className={cn('input-nexus text-caption', quantity === null && 'border-danger')}
                                        value={row.quantity}
                                        onChange={(event) => onChange({ quantity: event.target.value })}
                                        inputMode="decimal"
                                        aria-invalid={quantity === null}
                                    />
                                </div>
                                <div>
                                    <label className="mb-1 block text-micro text-muted-foreground" htmlFor={`${inputId}-unit`}>{t('receiptScanner:row.unit')}</label>
                                    <select
                                        id={`${inputId}-unit`}
                                        className="input-nexus text-caption"
                                        value={row.unit}
                                        onChange={(event) => onChange({ unit: event.target.value as ReceiptUnit })}
                                    >
                                        {RECEIPT_UNITS.map((unit) => (
                                            <option key={unit} value={unit}>{t(`receiptScanner:units.${unit}`)}</option>
                                        ))}
                                    </select>
                                </div>
                                <div role="group" aria-label={t('receiptScanner:row.location')} className="flex h-10 min-w-0 overflow-hidden rounded-input border border-border sm:justify-self-start">
                                    {STAGING_LOCATIONS.map((location) => {
                                        const Icon = LOCATION_ICONS[location];
                                        const active = row.location === location;
                                        return (
                                            <button
                                                key={location}
                                                type="button"
                                                aria-pressed={active}
                                                title={t(`pantry:locations.${location}`)}
                                                aria-label={t(`pantry:locations.${location}`)}
                                                onClick={() => onChange({ location })}
                                                className={cn(
                                                    'flex min-w-0 flex-1 items-center justify-center transition-colors sm:w-10 sm:flex-none',
                                                    active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-surface-2',
                                                )}
                                            >
                                                <Icon className="h-4 w-4" />
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                            {quantity === null && <p className="text-micro text-danger">{t('receiptScanner:row.invalidQuantity')}</p>}
                            {imperialHint && <p className="text-micro text-muted-foreground">{t('receiptScanner:row.imperial', { amount: imperialHint })}</p>}

                            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
                                <DatePicker
                                    label={t('receiptScanner:row.expiry')}
                                    type="date"
                                    value={row.expiresOn}
                                    onChange={(value) => onChange({ expiresOn: value })}
                                />
                                <div>
                                    <label className="mb-1.5 block text-caption font-medium text-foreground" htmlFor={`${inputId}-category`}>{t('receiptScanner:row.category')}</label>
                                    <select
                                        id={`${inputId}-category`}
                                        className="input-nexus text-caption"
                                        value={row.category}
                                        onChange={(event) => onChange({ category: event.target.value as StagedRow['category'] })}
                                    >
                                        {RECEIPT_CATEGORIES.map((category) => (
                                            <option key={category} value={category}>{t(`receiptScanner:categories.${category}`)}</option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            {/* More of what is at home, or a pantry item of its own. */}
                            {best ? (
                                <div className="space-y-1.5">
                                    <div role="radiogroup" aria-label={t('receiptScanner:match.choose')} className="grid grid-cols-2 gap-1.5">
                                        <button
                                            type="button"
                                            role="radio"
                                            aria-checked={row.action === 'increment'}
                                            disabled={!matches.some((candidate) => candidate.unitCompatible)}
                                            onClick={() => choose('increment', (matches.find((candidate) => candidate.unitCompatible) ?? best).pantryItemId)}
                                            className={cn(
                                                'flex min-h-[44px] items-center gap-2 rounded-input border px-2.5 py-1.5 text-left text-caption transition-colors disabled:cursor-not-allowed disabled:opacity-50',
                                                row.action === 'increment' ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-foreground hover:bg-surface-2',
                                            )}
                                        >
                                            <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
                                            <span className="min-w-0">
                                                <span className="line-clamp-2 font-medium leading-tight [overflow-wrap:anywhere]">{t('receiptScanner:match.increment', { name: (match ?? best).name })}</span>
                                                <span className="block truncate text-micro opacity-80">
                                                    {(match ?? best).quantity !== null
                                                        ? t('receiptScanner:match.current', { quantity: formatKitchenQuantity((match ?? best).quantity as number, (match ?? best).unit, units) })
                                                        : t(`pantry:locations.${(match ?? best).location}`, { defaultValue: (match ?? best).location })}
                                                </span>
                                            </span>
                                        </button>
                                        <button
                                            type="button"
                                            role="radio"
                                            aria-checked={row.action === 'create'}
                                            onClick={() => choose('create')}
                                            className={cn(
                                                'flex min-h-[44px] items-center gap-2 rounded-input border px-2.5 py-1.5 text-left text-caption transition-colors',
                                                row.action === 'create' ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-foreground hover:bg-surface-2',
                                            )}
                                        >
                                            <PackagePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
                                            <span className="truncate font-medium">{t('receiptScanner:match.create')}</span>
                                        </button>
                                    </div>
                                    {row.action === 'increment' && matches.length > 1 && (
                                        <select
                                            className="input-nexus text-caption"
                                            aria-label={t('receiptScanner:match.choose')}
                                            value={row.pantryItemId ?? ''}
                                            onChange={(event) => choose('increment', event.target.value)}
                                        >
                                            {matches.map((candidate) => (
                                                <option key={candidate.pantryItemId} value={candidate.pantryItemId} disabled={!candidate.unitCompatible}>
                                                    {candidate.name}
                                                    {candidate.quantity !== null ? ` · ${formatNumber(candidate.quantity)}${candidate.unit ? ` ${candidate.unit}` : ''}` : ''}
                                                    {candidate.expiresOn ? ` · ${candidate.expiresOn}` : ''}
                                                </option>
                                            ))}
                                        </select>
                                    )}
                                    {row.action === 'increment' && incrementPreview && (
                                        <p className="text-micro text-muted-foreground">{incrementPreview}</p>
                                    )}
                                    {row.action === 'increment' && match && !incrementPreview && quantity !== null && (
                                        <p className="text-micro text-danger">{t('receiptScanner:match.unitMismatch', { unit: match.unit ?? t('receiptScanner:units.each') })}</p>
                                    )}
                                    {!best.unitCompatible && row.action === 'create' && (
                                        <p className="text-micro text-muted-foreground">{t('receiptScanner:match.unitMismatch', { unit: best.unit ?? t('receiptScanner:units.each') })}</p>
                                    )}
                                </div>
                            ) : (
                                <p className="text-micro text-muted-foreground">{t('receiptScanner:match.none')}</p>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </li>
    );
};

export default StagedItemRow;
