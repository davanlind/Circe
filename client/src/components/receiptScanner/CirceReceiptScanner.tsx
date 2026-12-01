import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Camera, Check, ChevronDown, FileText, FileUp, Loader2, ReceiptText, Scale } from 'lucide-react';
import type {
    ReceiptCommitConflict,
    ReceiptCommitResult,
    ReceiptScanResponse,
} from '@openfamily/shared';
import { Button, DatePicker, Dialog, Input, Select, useToast } from '../ui';
import { Emblem } from '../ui/Emblem';
import { useAuth } from '../../contexts/AuthContext';
import { useUnits } from '../../contexts/HouseholdPreferencesContext';
import { useCategories } from '../../hooks/useCategories';
import { api, ApiError } from '../../lib/api';
import { cn } from '../../lib/utils';
import { currencySymbol, formatMoney } from '../../lib/units';
import { MAX_UPLOAD_BYTES, prepareReceiptUpload, RECEIPT_FILE_ACCEPT, type PreparedReceipt } from './compressReceiptImage';
import { StagedItemRow } from './StagedItemRow';
import {
    applyConflicts,
    buildCommitRequest,
    invalidRows,
    needsReview,
    parseMoney,
    reconcileWithTotal,
    stageRows,
    type StagedRow,
} from './stagingModel';
import './receiptScanner.css';

// Circe Receipt Scanner (Pantry & Budget Stager). The phone's camera (or a
// photo or PDF) goes to Gemini through the server; what it read comes back as
// a staged receipt the family edits in one sheet: which rows go into the
// pantry, their names, quantities, units, use-by dates and categories, and
// whether each is more of something already at home or a new pantry item.
// The rows are checked against the receipt's total. Nothing is saved until
// "Confirm & Commit", which writes everything in one transaction.

type Phase =
    | { kind: 'closed' }
    | { kind: 'preparing' }
    | { kind: 'reading' }
    | { kind: 'error'; message: string }
    | { kind: 'review' }
    | { kind: 'committing' };

interface CirceReceiptScannerProps {
    /** Called once a receipt has been committed, so the page can reload. */
    onCommitted?: (result: ReceiptCommitResult) => void;
    className?: string;
}

const SLOW_AFTER_SECONDS = 12;

export const CirceReceiptScanner: React.FC<CirceReceiptScannerProps> = ({ onCommitted, className }) => {
    const { t } = useTranslation(['receiptScanner', 'receipts', 'budget', 'common']);
    const { showToast } = useToast();
    const { user } = useAuth();
    const { categories } = useCategories();
    const units = useUnits();
    const cameraInput = useRef<HTMLInputElement>(null);
    const libraryInput = useRef<HTMLInputElement>(null);

    const [phase, setPhase] = useState<Phase>({ kind: 'closed' });
    const [preview, setPreview] = useState<PreparedReceipt | null>(null);
    const [scan, setScan] = useState<ReceiptScanResponse | null>(null);
    const [merchant, setMerchant] = useState('');
    const [purchaseDate, setPurchaseDate] = useState('');
    const [total, setTotal] = useState('');
    const [rows, setRows] = useState<StagedRow[]>([]);
    const [ticked, setTicked] = useState<Set<string>>(new Set());
    const [expenseOn, setExpenseOn] = useState(false);
    const [expenseCategory, setExpenseCategory] = useState('');
    const [onlyToCheck, setOnlyToCheck] = useState(false);
    const [showOther, setShowOther] = useState(false);
    const [seconds, setSeconds] = useState(0);

    const canExpense = Boolean(user?.is_owner) || (user?.role ?? '').toLowerCase() !== 'enfant';
    const currency = scan?.receipt.currency ?? units.currency;
    const money = (amount: number) => formatMoney(amount, units, currency);

    // A slow reading says so, so the wait never looks stuck.
    useEffect(() => {
        if (phase.kind !== 'reading') return undefined;
        setSeconds(0);
        const timer = window.setInterval(() => setSeconds((value) => value + 1), 1000);
        return () => window.clearInterval(timer);
    }, [phase.kind]);

    // The preview's object URL lives as long as the sheet.
    useEffect(() => () => { if (preview?.previewUrl) URL.revokeObjectURL(preview.previewUrl); }, [preview]);

    const errorText = (error: unknown): string => {
        if (error instanceof ApiError) {
            if (error.message === 'RECEIPT_AI_NOT_CONFIGURED') return t('receipts:errors.notConfigured');
            if (error.status === 415 || error.message === 'unsupported_file') return t('receipts:errors.unsupported');
            if (error.status === 413) return t('receipts:errors.tooLarge');
            if (error.status === 422 || error.message === 'no_items') return t('receiptScanner:errors.noItems');
            if (error.status === 429) return t('receiptScanner:errors.rateLimited');
            if (error.message === 'AI_UNAUTHORIZED') return t('receipts:errors.unauthorized');
            if (error.message === 'AI_MODEL_NOT_FOUND') return t('receipts:errors.model');
        }
        return t('receipts:errors.failed');
    };

    const startReview = (result: ReceiptScanResponse) => {
        setScan(result);
        setMerchant(result.receipt.merchant ?? '');
        setPurchaseDate(result.receipt.purchaseDate);
        setTotal(result.receipt.total === null ? '' : result.receipt.total.toFixed(2));
        setRows(stageRows(result));
        setTicked(new Set(result.shoppingMatches.map((match) => match.shoppingItemId)));
        setExpenseCategory(result.suggestedExpenseCategory);
        setExpenseOn(canExpense && result.receipt.total !== null);
        setOnlyToCheck(false);
        setShowOther(false);
        setPhase({ kind: 'review' });
    };

    // Each reading has a number: closing the sheet while Gemini is still
    // reading drops that answer when it arrives.
    const reading = useRef(0);

    const read = async (file: File | undefined) => {
        if (!file) return;
        const ticket = ++reading.current;
        const stillWanted = () => ticket === reading.current;
        setScan(null);
        setPreview(null);
        setPhase({ kind: 'preparing' });
        try {
            const prepared = await prepareReceiptUpload(file);
            if (!stillWanted()) {
                if (prepared.previewUrl) URL.revokeObjectURL(prepared.previewUrl);
                return;
            }
            setPreview(prepared);
            if (prepared.blob.size > MAX_UPLOAD_BYTES) {
                setPhase({ kind: 'error', message: t('receipts:errors.tooLarge') });
                return;
            }
            setPhase({ kind: 'reading' });
            const form = new FormData();
            form.append('receipt', prepared.blob, prepared.fileName);
            const res = await api.postForm<{ success: boolean; data: ReceiptScanResponse }>('/api/pantry/receipt-scanner/parse', form);
            if (!stillWanted()) return;
            if (!res?.data?.receipt || !Array.isArray(res.data.receipt.items) || res.data.receipt.items.length === 0) {
                throw new ApiError('no_items', 422);
            }
            startReview(res.data);
        } catch (error) {
            if (stillWanted()) setPhase({ kind: 'error', message: errorText(error) });
        }
    };

    const close = () => {
        reading.current += 1;
        setPhase({ kind: 'closed' });
        setPreview(null);
    };

    const pick = (input: React.RefObject<HTMLInputElement | null>) => {
        if (input.current) {
            input.current.value = '';
            input.current.click();
        }
    };

    const updateRow = (id: string, change: Partial<StagedRow>) =>
        setRows((prev) => prev.map((row) => (row.id === id ? { ...row, ...change } : row)));

    // ── Derived ──────────────────────────────────────────────────────────────
    const totalAmount = parseMoney(total);
    const reconciliation = useMemo(
        () => (scan ? reconcileWithTotal(scan.reconciliation, totalAmount) : null),
        [scan, totalAmount],
    );
    const pantryRows = rows.filter((row) => row.source.isPantryItem);
    const otherRows = rows.filter((row) => !row.source.isPantryItem);
    const toCheck = rows.filter((row) => needsReview(row, reconciliation));
    const included = rows.filter((row) => row.include);
    const invalid = invalidRows(rows);
    const expenseReady = expenseOn && canExpense && totalAmount !== null && totalAmount > 0 && Boolean(expenseCategory);
    const nothingToCommit = included.length === 0 && ticked.size === 0 && !expenseReady;
    const creates = included.filter((row) => row.action === 'create').length;
    const increments = included.length - creates;
    const committing = phase.kind === 'committing';
    const shown = (list: StagedRow[]) => (onlyToCheck ? list.filter((row) => needsReview(row, reconciliation)) : list);

    const commit = async () => {
        if (!scan || nothingToCommit || invalid.length > 0 || committing) return;
        setPhase({ kind: 'committing' });
        const body = buildCommitRequest(
            { merchant, purchaseDate: purchaseDate || scan.receipt.purchaseDate, currency },
            rows,
            ticked,
            { enabled: expenseReady, amount: total, category: expenseCategory },
        );
        try {
            const res = await api.post<{ success: boolean; data: ReceiptCommitResult }>('/api/pantry/receipt-scanner/commit', body);
            const done = res.data;
            const parts = [
                ...(done.created > 0 ? [t('receiptScanner:commit.created', { count: done.created })] : []),
                ...(done.incremented > 0 ? [t('receiptScanner:commit.incremented', { count: done.incremented })] : []),
                ...(done.shoppingChecked > 0 ? [t('receiptScanner:commit.shopping', { count: done.shoppingChecked })] : []),
                ...(done.expenseId && body.expense ? [t('receiptScanner:commit.expense', { amount: money(body.expense.amount) })] : []),
            ];
            showToast({ title: t('receiptScanner:commit.done'), description: parts.join(' · ') });
            close();
            onCommitted?.(done);
        } catch (error) {
            setPhase({ kind: 'review' });
            if (error instanceof ApiError && error.status === 409) {
                const conflicts = ((error.body as { conflicts?: ReceiptCommitConflict[] } | undefined)?.conflicts) ?? [];
                setRows((prev) => applyConflicts(prev, conflicts));
                setOnlyToCheck(false);
                showToast({ title: t('receiptScanner:commit.conflictTitle'), description: t('receiptScanner:commit.conflictBody') });
                return;
            }
            showToast({
                title: error instanceof ApiError && error.status === 403 ? t('receipts:errors.parentsOnly') : t('receiptScanner:commit.failed'),
            });
        }
    };

    const budgetOptions = useMemo(() => {
        const list = categories.budget.includes(expenseCategory) || !expenseCategory ? categories.budget : [expenseCategory, ...categories.budget];
        return list.map((value) => ({ value, label: t(`budget:categories.${value}`, { defaultValue: value }) }));
    }, [categories.budget, expenseCategory, t]);

    const reviewing = phase.kind === 'review' || phase.kind === 'committing';
    const title = reviewing ? t('receiptScanner:sheet.reviewTitle') : t('receiptScanner:sheet.title');

    const renderRows = (list: StagedRow[]) => (
        <ul className="space-y-2">
            {list.map((row) => (
                <StagedItemRow
                    key={row.id}
                    row={row}
                    flagged={needsReview(row, reconciliation)}
                    suspect={Boolean(reconciliation?.suspectItemIds.includes(row.id))}
                    money={money}
                    units={units}
                    onChange={(change) => updateRow(row.id, change)}
                />
            ))}
        </ul>
    );

    return (
        <>
            <div className={cn('flex flex-wrap gap-2', className)}>
                <Button type="button" size="lg" className="glow-hearth flex-1 sm:flex-none" onClick={() => pick(cameraInput)}>
                    <ReceiptText className="mr-2 h-5 w-5" />
                    {t('receiptScanner:entry.scan')}
                </Button>
                <Button type="button" size="lg" variant="secondary" className="flex-1 sm:flex-none" onClick={() => pick(libraryInput)}>
                    <FileUp className="mr-2 h-5 w-5" />
                    {t('receiptScanner:entry.upload')}
                </Button>
            </div>
            {/* The rear camera straight away on a phone; on a computer, a file picker. */}
            <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void read(e.target.files?.[0]); }} />
            <input ref={libraryInput} type="file" accept={RECEIPT_FILE_ACCEPT} className="hidden" onChange={(e) => { void read(e.target.files?.[0]); }} />

            <Dialog
                open={phase.kind !== 'closed'}
                onOpenChange={(open) => { if (!open && !committing) close(); }}
                title={title}
                description={reviewing ? t('receiptScanner:sheet.reviewDescription') : undefined}
                className="sm:max-w-3xl"
            >
                {(phase.kind === 'preparing' || phase.kind === 'reading') && (
                    <div className="flex flex-col items-center gap-4 py-6 text-center" role="status" aria-live="polite">
                        {preview?.previewUrl ? (
                            <div className="receipt-scan-frame">
                                <img src={preview.previewUrl} alt="" />
                                <div className="receipt-scan-sweep" aria-hidden="true" />
                            </div>
                        ) : preview?.kind === 'pdf' ? (
                            <div className="receipt-scan-frame flex flex-col items-center justify-center gap-2">
                                <FileText className="h-10 w-10 text-hearth" aria-hidden="true" />
                                <span className="text-micro text-muted-foreground">{t('receiptScanner:reading.pdf')}</span>
                                <div className="receipt-scan-sweep" aria-hidden="true" />
                            </div>
                        ) : (
                            <Emblem name="scrollUnfurled" className="icon-glow h-16 w-16 animate-pulse motion-reduce:animate-none" />
                        )}
                        <p className="text-glow-hearth font-serif text-h2 text-foreground">
                            {phase.kind === 'preparing' ? t('receiptScanner:reading.preparing') : t('receiptScanner:reading.title')}
                        </p>
                        <p className="max-w-sm text-body-sm text-muted-foreground">
                            {phase.kind === 'reading' && seconds >= SLOW_AFTER_SECONDS ? t('receiptScanner:reading.slow') : t('receiptScanner:reading.body')}
                        </p>
                        <Loader2 className="h-5 w-5 animate-spin text-hearth motion-reduce:animate-none" aria-hidden="true" />
                        <Button type="button" variant="ghost" size="sm" onClick={close}>{t('common:actions.cancel')}</Button>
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

                {reviewing && scan && reconciliation && (
                    <div className="space-y-6">
                        {/* The receipt itself */}
                        <section className="space-y-3">
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_10rem_8rem]">
                                <div className="col-span-2 sm:col-span-1">
                                    <Input
                                        id="receipt-scanner-merchant"
                                        label={t('receiptScanner:receipt.merchant')}
                                        value={merchant}
                                        onChange={(e) => setMerchant(e.target.value)}
                                        placeholder={t('receiptScanner:receipt.merchantPlaceholder')}
                                        maxLength={100}
                                    />
                                </div>
                                <DatePicker label={t('receiptScanner:receipt.date')} type="date" value={purchaseDate} onChange={setPurchaseDate} />
                                <Input
                                    id="receipt-scanner-total"
                                    label={`${t('receiptScanner:receipt.total')} (${currency === units.currency ? currencySymbol(units) : currency})`}
                                    value={total}
                                    onChange={(e) => setTotal(e.target.value)}
                                    inputMode="decimal"
                                    className="font-serif tabular-nums"
                                />
                            </div>
                            <p className="text-micro text-muted-foreground">
                                {t('receiptScanner:receipt.rows', { count: rows.length })}
                                {toCheck.length > 0 && <> · <span className="font-medium text-warning">{t('receiptScanner:receipt.toCheck', { count: toCheck.length })}</span></>}
                                {' · '}{t('receiptScanner:receipt.readBy', { model: scan.model })}
                            </p>
                            {scan.warnings.filter((warning) => warning !== 'total_unreadable').length > 0 && (
                                <ul className="space-y-1">
                                    {scan.warnings.filter((warning) => warning !== 'total_unreadable').map((warning) => (
                                        <li key={warning} className="flex items-start gap-2 text-caption text-muted-foreground">
                                            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" aria-hidden="true" />
                                            {t(`receiptScanner:warnings.${warning}`)}
                                        </li>
                                    ))}
                                </ul>
                            )}

                            {/* Do the rows add up to the total? */}
                            <div
                                className={cn(
                                    'flex items-start gap-3 rounded-input border px-3 py-2.5',
                                    reconciliation.status === 'balanced' ? 'border-hearth/40 bg-hearth/5' : 'border-warning/50 bg-warning/10',
                                )}
                                role="status"
                            >
                                {reconciliation.status === 'balanced'
                                    ? <Check className="receipt-balanced-mark mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                                    : <Scale className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />}
                                <p className="text-caption text-foreground">
                                    {reconciliation.status === 'balanced' && t('receiptScanner:reconcile.balanced', { lines: money(reconciliation.linesTotal), total: money(reconciliation.total ?? 0) })}
                                    {reconciliation.status === 'mismatch' && t('receiptScanner:reconcile.mismatch', {
                                        lines: money(reconciliation.linesTotal),
                                        total: money(reconciliation.total ?? 0),
                                        difference: money(Math.abs(reconciliation.difference ?? 0)),
                                    })}
                                    {reconciliation.status === 'incomplete' && t('receiptScanner:reconcile.incomplete', { lines: money(reconciliation.linesTotal), total: money(reconciliation.total ?? 0) })}
                                    {reconciliation.status === 'no_total' && t('receiptScanner:reconcile.noTotal', { lines: money(reconciliation.linesTotal) })}
                                </p>
                            </div>
                        </section>

                        {/* Into the pantry */}
                        <section className="space-y-2.5">
                            <div className="flex flex-wrap items-end justify-between gap-2">
                                <div className="min-w-0">
                                    <h3 className="font-serif text-body font-semibold text-foreground">{t('receiptScanner:groups.pantry')}</h3>
                                    <p className="text-caption text-muted-foreground">{t('receiptScanner:groups.pantryHint')}</p>
                                </div>
                                <div className="flex flex-wrap items-center gap-3">
                                    {toCheck.length > 0 && (
                                        <label className="flex cursor-pointer items-center gap-2 text-caption text-foreground">
                                            <input
                                                type="checkbox"
                                                className="h-4 w-4 accent-[rgb(var(--primary))]"
                                                checked={onlyToCheck}
                                                onChange={(e) => setOnlyToCheck(e.target.checked)}
                                            />
                                            {t('receiptScanner:receipt.onlyToCheck')}
                                        </label>
                                    )}
                                    <span className="text-caption text-muted-foreground">
                                        {t('receiptScanner:groups.selected', { count: included.length, total: rows.length })}
                                    </span>
                                </div>
                            </div>
                            {renderRows(shown(pantryRows))}
                        </section>

                        {/* Bags, cleaning, fees and discounts */}
                        {otherRows.length > 0 && (
                            <section className="space-y-2.5">
                                <button
                                    type="button"
                                    className="flex w-full items-center justify-between gap-2 text-left"
                                    aria-expanded={showOther || onlyToCheck}
                                    onClick={() => setShowOther((value) => !value)}
                                >
                                    <span className="min-w-0">
                                        <span className="block font-serif text-body font-semibold text-foreground">
                                            {t('receiptScanner:groups.other')} <span className="font-sans text-caption font-normal text-muted-foreground">{otherRows.length}</span>
                                        </span>
                                        <span className="block text-caption text-muted-foreground">{t('receiptScanner:groups.otherHint')}</span>
                                    </span>
                                    <ChevronDown className={cn('h-5 w-5 shrink-0 text-muted-foreground transition-transform', (showOther || onlyToCheck) && 'rotate-180')} aria-hidden="true" />
                                </button>
                                {(showOther || onlyToCheck) && renderRows(shown(otherRows))}
                            </section>
                        )}

                        {/* Shopping list */}
                        {scan.shoppingMatches.length > 0 && (
                            <section className="space-y-2.5">
                                <div>
                                    <h3 className="font-serif text-body font-semibold text-foreground">{t('receiptScanner:groups.shopping')}</h3>
                                    <p className="text-caption text-muted-foreground">{t('receiptScanner:groups.shoppingHint')}</p>
                                </div>
                                <ul className="space-y-1.5">
                                    {scan.shoppingMatches.map((match) => {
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
                                                        <span className="block truncate text-micro text-muted-foreground">{t('receiptScanner:groups.matchedTo', { name: match.lineName })}</span>
                                                    </span>
                                                </label>
                                            </li>
                                        );
                                    })}
                                </ul>
                            </section>
                        )}

                        {/* Budget: one grocery expense */}
                        <section className="space-y-2.5">
                            <h3 className="font-serif text-body font-semibold text-foreground">{t('receiptScanner:expense.title')}</h3>
                            {canExpense ? (
                                <div className="rounded-input border border-border bg-surface-2/40 p-3">
                                    <label className="flex cursor-pointer items-center gap-3">
                                        <input
                                            type="checkbox"
                                            className="h-5 w-5 shrink-0 accent-[rgb(var(--primary))]"
                                            checked={expenseOn}
                                            onChange={(e) => setExpenseOn(e.target.checked)}
                                        />
                                        <span className="min-w-0 flex-1 text-body text-foreground">
                                            {t('receiptScanner:expense.toggle')}
                                            {totalAmount !== null && totalAmount > 0 && (
                                                <span className="block font-serif text-caption tabular-nums text-muted-foreground">{money(totalAmount)}</span>
                                            )}
                                        </span>
                                    </label>
                                    {expenseOn && (
                                        <div className="mt-3">
                                            <label className="mb-1.5 block text-caption font-medium text-foreground">{t('receiptScanner:expense.category')}</label>
                                            <Select value={expenseCategory} onValueChange={setExpenseCategory} options={budgetOptions} />
                                            {(totalAmount === null || totalAmount <= 0) && (
                                                <p className="mt-1.5 text-micro text-warning">{t('receiptScanner:expense.noAmount')}</p>
                                            )}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <p className="text-caption text-muted-foreground">{t('receiptScanner:expense.parentsOnly')}</p>
                            )}
                        </section>

                        {/* Stays in reach at the foot of the sheet while the list scrolls. */}
                        <div className="sticky bottom-0 -mx-5 -mb-4 flex flex-wrap items-center justify-end gap-x-2 gap-y-1.5 border-t border-border bg-background px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:-mx-6 md:-mb-5 md:px-6">
                            <p className="w-full min-w-0 text-micro text-muted-foreground sm:mr-auto sm:w-auto" aria-live="polite">
                                {invalid.length > 0
                                    ? <span className="font-medium text-danger">{t('receiptScanner:commit.fixRows', { count: invalid.length })}</span>
                                    : t('receiptScanner:commit.summary', { created: creates, incremented: increments })}
                            </p>
                            <Button type="button" variant="secondary" disabled={committing} onClick={close}>
                                {t('common:actions.cancel')}
                            </Button>
                            <Button
                                type="button"
                                className="glow-hearth flex-1 sm:flex-none"
                                disabled={committing || nothingToCommit || invalid.length > 0}
                                onClick={() => { void commit(); }}
                            >
                                {committing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                                {committing ? t('receiptScanner:commit.working') : t('receiptScanner:commit.button')}
                            </Button>
                        </div>
                    </div>
                )}
            </Dialog>
        </>
    );
};

export default CirceReceiptScanner;
