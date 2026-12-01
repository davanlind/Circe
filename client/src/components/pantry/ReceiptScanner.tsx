import React, { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Archive, Camera, Check, FileUp, Loader2, ReceiptText, Refrigerator, Snowflake } from 'lucide-react';
import type {
    ReceiptApplyRequest,
    ReceiptApplyResult,
    ReceiptItemCategory,
    ReceiptScanResult,
    ReceiptStorageLocation,
} from '@openfamily/shared';
import { Button, DatePicker, Dialog, Input, Select, useToast } from '../ui';
import { Emblem } from '../ui/Emblem';
import { useAuth } from '../../contexts/AuthContext';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { useCategories } from '../../hooks/useCategories';
import { api, ApiError } from '../../lib/api';
import { cn } from '../../lib/utils';
import { currencySymbol, formatMoney } from '../../lib/units';
import { MAX_RECEIPT_BYTES, prepareReceiptFile, RECEIPT_ACCEPT } from './receiptFile';

// Circe: Scan Receipt. A photo (the phone's camera) or a photo/PDF from the
// library is read by Gemini on the server; the family checks what was read in
// one sheet, then a single tap puts the products in the pantry, ticks the
// shopping list and adds the expense to the budget (routes/pantryReceipts).
// The sheet is the only glass layer: rows inside it are plain fills.

const LOCATIONS: ReceiptStorageLocation[] = ['fridge', 'freezer', 'cupboard'];
const LOCATION_ICONS: Record<ReceiptStorageLocation, typeof Archive> = {
    fridge: Refrigerator,
    freezer: Snowflake,
    cupboard: Archive,
};

interface LineDraft {
    id: string;
    include: boolean;
    name: string;
    genericName: string;
    quantity: string;
    unit: string | null;
    location: ReceiptStorageLocation;
    useByDate: string;
    linePrice: number | null;
    category: ReceiptItemCategory;
    isPantryItem: boolean;
}

type Phase =
    | { kind: 'closed' }
    | { kind: 'reading' }
    | { kind: 'error'; message: string }
    | { kind: 'review'; result: ReceiptScanResult }
    | { kind: 'applying'; result: ReceiptScanResult };

const parseAmount = (value: string): number | null => {
    const number = Number(value.replace(',', '.').replace(/[^0-9.]/g, ''));
    return value.trim() && Number.isFinite(number) ? Math.round(number * 100) / 100 : null;
};

interface ReceiptScannerProps {
    /** Called once a receipt has been applied, so the page can reload. */
    onApplied?: (result: ReceiptApplyResult) => void;
    className?: string;
}

export const ReceiptScanner: React.FC<ReceiptScannerProps> = ({ onApplied, className }) => {
    const { t } = useTranslation(['receipts', 'pantry', 'budget', 'common']);
    const { showToast } = useToast();
    const { user } = useAuth();
    const { categories } = useCategories();
    const cameraInput = useRef<HTMLInputElement>(null);
    const libraryInput = useRef<HTMLInputElement>(null);

    const [phase, setPhase] = useState<Phase>({ kind: 'closed' });
    const [store, setStore] = useState('');
    const [date, setDate] = useState('');
    const [total, setTotal] = useState('');
    const [lines, setLines] = useState<LineDraft[]>([]);
    const [ticked, setTicked] = useState<Set<string>>(new Set());
    const [budgetOn, setBudgetOn] = useState(false);
    const [budgetCategory, setBudgetCategory] = useState('');

    const canBudget = Boolean(user?.is_owner) || (user?.role ?? '').toLowerCase() !== 'enfant';
    // Receipt prices and the budget total in the household's currency and
    // style (Settings > Household units), like the Budget page.
    const units = useUnits();
    const money = (amount: number) => formatMoney(amount, units);

    const errorText = (error: unknown): string => {
        if (error instanceof ApiError) {
            if (error.message === 'RECEIPT_AI_NOT_CONFIGURED') return t('receipts:errors.notConfigured');
            if (error.status === 415 || error.message === 'unsupported_file') return t('receipts:errors.unsupported');
            if (error.status === 413) return t('receipts:errors.tooLarge');
            if (error.message === 'AI_UNAUTHORIZED') return t('receipts:errors.unauthorized');
            if (error.message === 'AI_MODEL_NOT_FOUND') return t('receipts:errors.model');
        }
        return t('receipts:errors.failed');
    };

    const startReview = (result: ReceiptScanResult) => {
        setStore(result.store.name ?? '');
        setDate(result.purchaseDate);
        setTotal(result.total === null ? '' : result.total.toFixed(2));
        setLines(result.lines.map((line) => ({
            id: line.id,
            include: line.isPantryItem,
            name: line.name,
            genericName: line.genericName,
            quantity: String(line.quantity),
            unit: line.unit,
            location: line.location,
            useByDate: line.useByDate ?? '',
            linePrice: line.linePrice,
            category: line.category,
            isPantryItem: line.isPantryItem,
        })));
        setTicked(new Set(result.shoppingMatches.map((match) => match.shoppingItemId)));
        setBudgetCategory(result.suggestedBudgetCategory);
        setBudgetOn(canBudget && result.total !== null);
        setPhase({ kind: 'review', result });
    };

    // Each reading has a number: closing the sheet while Gemini is still
    // reading drops that answer when it arrives.
    const reading = useRef(0);

    const read = async (file: File | undefined) => {
        if (!file) return;
        const ticket = ++reading.current;
        const stillWanted = () => ticket === reading.current;
        setPhase({ kind: 'reading' });
        try {
            const prepared = await prepareReceiptFile(file);
            if (prepared.size > MAX_RECEIPT_BYTES) {
                if (stillWanted()) setPhase({ kind: 'error', message: t('receipts:errors.tooLarge') });
                return;
            }
            const form = new FormData();
            const name = prepared === file ? file.name || 'receipt' : 'receipt.jpg';
            form.append('receipt', prepared, name);
            const res = await api.postForm<{ success: boolean; data: ReceiptScanResult }>('/api/pantry/receipts/scan', form);
            if (!stillWanted()) return;
            // Not a receipt, or nothing legible on it.
            if (!res?.data || !Array.isArray(res.data.lines) || res.data.lines.length === 0) throw new Error('no receipt');
            startReview(res.data);
        } catch (error) {
            if (stillWanted()) setPhase({ kind: 'error', message: errorText(error) });
        }
    };

    const close = () => {
        reading.current += 1;
        setPhase({ kind: 'closed' });
    };

    const pick = (input: React.RefObject<HTMLInputElement>) => {
        if (input.current) {
            input.current.value = '';
            input.current.click();
        }
    };

    const updateLine = (id: string, change: Partial<LineDraft>) =>
        setLines((prev) => prev.map((line) => (line.id === id ? { ...line, ...change } : line)));

    const included = lines.filter((line) => line.include && line.name.trim());
    const totalAmount = parseAmount(total);
    const budgetReady = budgetOn && canBudget && totalAmount !== null && totalAmount > 0 && Boolean(budgetCategory);
    const nothingToApply = included.length === 0 && ticked.size === 0 && !budgetReady;

    const apply = async () => {
        if (phase.kind !== 'review' || nothingToApply) return;
        const result = phase.result;
        setPhase({ kind: 'applying', result });
        const body: ReceiptApplyRequest = {
            store: store.trim() || null,
            purchaseDate: date || result.purchaseDate,
            total: totalAmount,
            pantryItems: included.map((line) => ({
                name: line.name.trim(),
                genericName: line.genericName,
                quantity: parseAmount(line.quantity),
                unit: line.unit,
                location: line.location,
                useByDate: line.useByDate || null,
                linePrice: line.linePrice,
                category: line.category,
            })),
            // Household products bought but not kept in the pantry still teach
            // Smart Restock (washing powder every month...).
            otherPurchases: lines
                .filter((line) => !line.include && !line.isPantryItem && line.name.trim())
                .map((line) => ({
                    name: line.name.trim(),
                    genericName: line.genericName,
                    quantity: parseAmount(line.quantity),
                    linePrice: line.linePrice,
                    category: line.category,
                })),
            checkShoppingItemIds: [...ticked],
            budget: budgetReady ? { enabled: true, category: budgetCategory, amount: totalAmount } : null,
        };
        try {
            const res = await api.post<{ success: boolean; data: ReceiptApplyResult }>('/api/pantry/receipts/apply', body);
            const done = res.data;
            const parts = [
                t('receipts:done.pantry', { count: done.pantryAdded + done.pantryRestocked }),
                t('receipts:done.shopping', { count: done.shoppingChecked }),
                ...(done.budgetEntryId && totalAmount ? [t('receipts:done.budget', { amount: money(totalAmount) })] : []),
            ];
            showToast({ title: t('receipts:done.title'), description: parts.join(' · ') });
            setPhase({ kind: 'closed' });
            onApplied?.(done);
        } catch (error) {
            setPhase({ kind: 'review', result });
            showToast({
                title: error instanceof ApiError && error.status === 403 ? t('receipts:errors.parentsOnly') : t('receipts:errors.apply'),
            });
        }
    };

    const budgetOptions = useMemo(() => {
        const list = categories.budget.includes(budgetCategory) || !budgetCategory ? categories.budget : [budgetCategory, ...categories.budget];
        return list.map((value) => ({ value, label: t(`budget:categories.${value}`, { defaultValue: value }) }));
    }, [categories.budget, budgetCategory, t]);

    const review = phase.kind === 'review' || phase.kind === 'applying' ? phase.result : null;
    const matches = review?.shoppingMatches ?? [];
    const applying = phase.kind === 'applying';

    return (
        <>
            <div className={cn('flex flex-wrap gap-2', className)}>
                <Button type="button" size="lg" className="glow-hearth flex-1 sm:flex-none" onClick={() => pick(cameraInput)}>
                    <ReceiptText className="mr-2 h-5 w-5" />
                    {t('receipts:scan.button')}
                </Button>
                <Button type="button" size="lg" variant="secondary" className="flex-1 sm:flex-none" onClick={() => pick(libraryInput)}>
                    <FileUp className="mr-2 h-5 w-5" />
                    {t('receipts:scan.upload')}
                </Button>
            </div>
            {/* The camera straight away on a phone; on a computer, a file picker. */}
            <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void read(e.target.files?.[0]); }} />
            <input ref={libraryInput} type="file" accept={RECEIPT_ACCEPT} className="hidden" onChange={(e) => { void read(e.target.files?.[0]); }} />

            <Dialog
                open={phase.kind !== 'closed'}
                onOpenChange={(open) => { if (!open && !applying) close(); }}
                title={review ? t('receipts:review.title') : t('receipts:scan.title')}
                description={review ? t('receipts:review.description') : undefined}
                className="sm:max-w-2xl"
            >
                {phase.kind === 'reading' && (
                    <div className="flex flex-col items-center gap-4 py-8 text-center" role="status" aria-live="polite">
                        <Emblem name="scrollUnfurled" className="icon-glow h-16 w-16 animate-pulse motion-reduce:animate-none" />
                        <p className="text-glow-hearth font-serif text-h2 text-foreground">{t('receipts:reading.title')}</p>
                        <p className="max-w-sm text-body-sm text-muted-foreground">{t('receipts:reading.body')}</p>
                        <Loader2 className="h-5 w-5 animate-spin text-hearth motion-reduce:animate-none" aria-hidden="true" />
                    </div>
                )}

                {phase.kind === 'error' && (
                    <div className="flex flex-col items-center gap-4 py-6 text-center">
                        <ReceiptText className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
                        <p className="max-w-md text-body text-foreground" role="alert">{phase.message}</p>
                        <div className="flex flex-wrap justify-center gap-2">
                            <Button type="button" variant="secondary" onClick={close}>{t('common:actions.cancel')}</Button>
                            <Button type="button" onClick={() => pick(cameraInput)}>
                                <Camera className="mr-2 h-4 w-4" />
                                {t('receipts:actions.retry')}
                            </Button>
                        </div>
                    </div>
                )}

                {review && (
                    <div className="space-y-6">
                        {/* The receipt itself */}
                        <section className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_8rem]">
                            <div className="col-span-2 sm:col-span-1">
                                <Input
                                    id="receipt-store"
                                    label={t('receipts:review.store')}
                                    value={store}
                                    onChange={(e) => setStore(e.target.value)}
                                    placeholder={t('receipts:review.storePlaceholder')}
                                    maxLength={100}
                                />
                            </div>
                            <DatePicker label={t('receipts:review.date')} type="date" value={date} onChange={setDate} />
                            <Input
                                id="receipt-total"
                                label={`${t('receipts:review.total')} (${currencySymbol(units)})`}
                                value={total}
                                onChange={(e) => setTotal(e.target.value)}
                                inputMode="decimal"
                            />
                            <p className="col-span-2 text-micro text-muted-foreground sm:col-span-3">
                                {t('receipts:review.linesCount', { count: review.lines.length })}
                                {!review.purchaseDateRead && <> · {t('receipts:review.dateGuessed')}</>}
                            </p>
                        </section>

                        {/* Budget */}
                        <section className="space-y-2.5">
                            <h3 className="font-serif text-body font-semibold text-foreground">{t('receipts:budget.title')}</h3>
                            {canBudget ? (
                                <div className="rounded-input border border-border bg-surface-2/40 p-3">
                                    <label className="flex cursor-pointer items-center gap-3">
                                        <input
                                            type="checkbox"
                                            className="h-5 w-5 shrink-0 accent-[rgb(var(--primary))]"
                                            checked={budgetOn}
                                            onChange={(e) => setBudgetOn(e.target.checked)}
                                        />
                                        <span className="min-w-0 flex-1 text-body text-foreground">
                                            {t('receipts:budget.toggle')}
                                            {totalAmount !== null && totalAmount > 0 && (
                                                <span className="block text-caption text-muted-foreground">{t('receipts:budget.amount', { amount: money(totalAmount) })}</span>
                                            )}
                                        </span>
                                    </label>
                                    {budgetOn && (
                                        <div className="mt-3">
                                            <label className="mb-1.5 block text-caption font-medium text-foreground">{t('receipts:budget.category')}</label>
                                            <Select value={budgetCategory} onValueChange={setBudgetCategory} options={budgetOptions} />
                                            {(totalAmount === null || totalAmount <= 0) && (
                                                <p className="mt-1.5 text-micro text-warning">{t('receipts:budget.noTotal')}</p>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <p className="text-caption text-muted-foreground">{t('receipts:budget.parentsOnly')}</p>
                            )}
                        </section>

                        {/* Shopping list */}
                        <section className="space-y-2.5">
                            <div>
                                <h3 className="font-serif text-body font-semibold text-foreground">{t('receipts:shopping.title')}</h3>
                                <p className="text-caption text-muted-foreground">{matches.length > 0 ? t('receipts:shopping.hint') : t('receipts:shopping.none')}</p>
                            </div>
                            {matches.length > 0 && (
                                <ul className="space-y-1.5">
                                    {matches.map((match) => {
                                        const on = ticked.has(match.shoppingItemId);
                                        return (
                                            <li key={match.shoppingItemId}>
                                                <label className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-input border border-border bg-surface-2/40 px-3 py-2">
                                                    <input
                                                        type="checkbox"
                                                        className="h-5 w-5 shrink-0 accent-[rgb(var(--primary))]"
                                                        checked={on}
                                                        onChange={() => setTicked((prev) => {
                                                            const next = new Set(prev);
                                                            if (next.has(match.shoppingItemId)) next.delete(match.shoppingItemId);
                                                            else next.add(match.shoppingItemId);
                                                            return next;
                                                        })}
                                                    />
                                                    <span className="min-w-0 flex-1">
                                                        <span className={cn('block truncate text-body font-medium text-foreground', on && 'line-through decoration-hearth/70')}>{match.shoppingItemName}</span>
                                                        <span className="block truncate text-micro text-muted-foreground">{t('receipts:shopping.matchedTo', { name: match.lineName })}</span>
                                                    </span>
                                                </label>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </section>

                        {/* Pantry */}
                        <section className="space-y-2.5">
                            <div className="flex flex-wrap items-end justify-between gap-2">
                                <div className="min-w-0">
                                    <h3 className="font-serif text-body font-semibold text-foreground">{t('receipts:pantry.title')}</h3>
                                    <p className="text-caption text-muted-foreground">{t('receipts:pantry.hint')}</p>
                                </div>
                                <span className="text-caption text-muted-foreground">{t('receipts:pantry.selected', { count: included.length, total: lines.length })}</span>
                            </div>
                            <ul className="space-y-2">
                                {lines.map((line) => (
                                    <li
                                        key={line.id}
                                        className={cn(
                                            'rounded-input border border-border px-3 py-2.5 transition-opacity',
                                            line.include ? 'bg-surface-2/40' : 'bg-transparent opacity-70',
                                        )}
                                    >
                                        <div className="flex items-start gap-3">
                                            <input
                                                type="checkbox"
                                                className="mt-3 h-5 w-5 shrink-0 accent-[rgb(var(--primary))]"
                                                checked={line.include}
                                                onChange={(e) => updateLine(line.id, { include: e.target.checked })}
                                                aria-label={t('receipts:pantry.include', { name: line.name })}
                                            />
                                            <div className="min-w-0 flex-1 space-y-2">
                                                <div className="flex items-center gap-2">
                                                    <input
                                                        className="input-nexus min-w-0 flex-1 text-body"
                                                        value={line.name}
                                                        onChange={(e) => updateLine(line.id, { name: e.target.value })}
                                                        maxLength={255}
                                                        aria-label={t('receipts:pantry.name')}
                                                    />
                                                    {line.linePrice !== null && (
                                                        <span className="shrink-0 text-caption tabular-nums text-muted-foreground">{money(line.linePrice)}</span>
                                                    )}
                                                </div>
                                                {!line.isPantryItem && (
                                                    <span className="inline-block rounded-full bg-surface-2 px-2 py-0.5 text-micro text-muted-foreground">{t('receipts:pantry.household')}</span>
                                                )}
                                                {line.include && (
                                                    <div className="grid grid-cols-[5.5rem_auto] items-end gap-2 sm:grid-cols-[5.5rem_auto_minmax(0,1fr)]">
                                                        <div>
                                                            <label className="mb-1 block text-micro text-muted-foreground" htmlFor={`receipt-qty-${line.id}`}>
                                                                {t('receipts:pantry.quantity')}{line.unit ? ` (${line.unit})` : ''}
                                                            </label>
                                                            <input
                                                                id={`receipt-qty-${line.id}`}
                                                                className="input-nexus text-caption"
                                                                value={line.quantity}
                                                                onChange={(e) => updateLine(line.id, { quantity: e.target.value })}
                                                                inputMode="decimal"
                                                            />
                                                        </div>
                                                        <div role="group" aria-label={t('pantry:form.location')} className="flex h-10 overflow-hidden rounded-input border border-border">
                                                            {LOCATIONS.map((location) => {
                                                                const Icon = LOCATION_ICONS[location];
                                                                const active = line.location === location;
                                                                return (
                                                                    <button
                                                                        key={location}
                                                                        type="button"
                                                                        aria-pressed={active}
                                                                        title={t(`pantry:locations.${location}`)}
                                                                        aria-label={t(`pantry:locations.${location}`)}
                                                                        onClick={() => updateLine(line.id, { location })}
                                                                        className={cn(
                                                                            'flex w-10 items-center justify-center transition-colors',
                                                                            active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-surface-2',
                                                                        )}
                                                                    >
                                                                        <Icon className="h-4 w-4" />
                                                                    </button>
                                                                );
                                                            })}
                                                        </div>
                                                        <div className="col-span-2 sm:col-span-1">
                                                            <DatePicker
                                                                label={t('receipts:pantry.useBy')}
                                                                type="date"
                                                                value={line.useByDate}
                                                                onChange={(value) => updateLine(line.id, { useByDate: value })}
                                                            />
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </section>

                        {/* Stays in reach at the foot of the sheet while the list scrolls. */}
                        <div className="sticky bottom-0 -mx-5 -mb-4 flex justify-end gap-2 border-t border-border bg-background px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:-mx-6 md:-mb-5 md:px-6">
                            <Button type="button" variant="secondary" disabled={applying} onClick={close}>
                                {t('common:actions.cancel')}
                            </Button>
                            <Button type="button" disabled={applying || nothingToApply} onClick={() => { void apply(); }}>
                                {applying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                                {applying ? t('receipts:actions.applying') : t('receipts:actions.apply')}
                            </Button>
                        </div>
                    </div>
                )}
            </Dialog>
        </>
    );
};

export default ReceiptScanner;
