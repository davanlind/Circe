import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, Check, CheckSquare, Lightbulb, ListPlus, Loader2, MapPinOff, Package, ShieldAlert, ShoppingCart, StickyNote, Waves, type LucideIcon } from 'lucide-react';
import { useCastSpell } from '../../contexts/CastSpellContext';
import { formatDateTime, formatTime, intlLocale } from '../../i18n/format';
import {
    deviceVerb,
    isLockItem,
    MAX_NOTE_LENGTH,
    PAGE_OF,
    toAction,
    type CastActionKind,
    type CastCardState,
    type CastPantryItemProposal,
    type CastPantryLocation,
    type CastShoppingItemProposal,
    type CastSmartHomeItemProposal,
    type CastTaskPriority,
} from '../../lib/castSpell';
import { cn } from '../../lib/utils';
import { DatePicker, Select } from '../ui';
import { Emblem } from '../ui/Emblem';
import { deviceIcon } from '../smartHome/deviceLook';
import { BeachFields } from './BeachFields';
import { Labelled, WELL } from './fields';

const ICONS: Readonly<Record<CastActionKind, LucideIcon>> = {
    add_shopping_items: ShoppingCart,
    update_pantry: Package,
    create_calendar_event: CalendarPlus,
    create_task: ListPlus,
    complete_task: CheckSquare,
    save_favourite_beach: Waves,
    remove_favourite_beach: MapPinOff,
    smart_home_action: Lightbulb,
    create_note: StickyNote,
};

const LOCATIONS: readonly CastPantryLocation[] = ['fridge', 'freezer', 'cupboard', 'other'];
const PRIORITIES: readonly CastTaskPriority[] = ['Haute', 'Moyenne', 'Basse'];

const fullDay = (day: string): string =>
    new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day}T12:00:00`));

// ── Fields ───────────────────────────────────────────────────────────────────

const Tick: React.FC<{ checked: boolean; label: string; onChange: () => void; disabled: boolean }> = ({ checked, label, onChange, disabled }) => (
    <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={onChange}
        // The box is small, the target is not.
        className="focus-circe-gold -m-1.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-input"
    >
        <span className={cn(
            'flex h-6 w-6 items-center justify-center rounded-md border-2 transition-colors duration-fast',
            checked ? 'border-circe-gold bg-circe-gold text-circe-midnight' : 'border-border-strong bg-background',
        )}>
            {checked && <Check className="h-4 w-4" strokeWidth={3} />}
        </span>
    </button>
);

/** A quantity, typed with a point or a comma. Blank is null. */
const QuantityField: React.FC<{ value: number | null; label: string; onChange: (value: number | null) => void; disabled: boolean }> = ({ value, label, onChange, disabled }) => {
    const [draft, setDraft] = useState(value === null ? '' : String(value));
    return (
        <input
            type="text"
            inputMode="decimal"
            aria-label={label}
            placeholder={label}
            value={draft}
            disabled={disabled}
            onChange={(event) => {
                const text = event.target.value.replace(/[^\d.,]/g, '').slice(0, 8);
                setDraft(text);
                const number = text.trim() === '' ? null : Number(text.replace(',', '.'));
                if (number === null || Number.isFinite(number)) onChange(number);
            }}
            className={cn(WELL, 'w-16 text-right tabular-nums')}
        />
    );
};

// ── Lines ────────────────────────────────────────────────────────────────────

interface LineProps<Item> {
    item: Item;
    on: boolean;
    locked: boolean;
    conflict: string | null;
    onToggle: () => void;
    onChange: (change: Partial<Item>) => void;
}

const ShoppingLine: React.FC<LineProps<CastShoppingItemProposal>> = ({ item, on, locked, onToggle, onChange }) => {
    const { t } = useTranslation(['castSpell', 'shopping']);
    return (
        <li className={cn('flex items-start gap-2 py-2', !on && 'opacity-60')}>
            <Tick checked={on} label={item.name} onChange={onToggle} disabled={locked} />
            <div className="min-w-0 flex-1 space-y-1">
                <div className="flex gap-1.5">
                    <input
                        value={item.name}
                        maxLength={255}
                        disabled={locked || !on}
                        aria-label={t('card.name')}
                        onChange={(event) => onChange({ name: event.target.value })}
                        className={cn(WELL, 'min-w-0 flex-1')}
                    />
                    <QuantityField value={item.quantity} label={t('card.quantity')} disabled={locked || !on} onChange={(quantity) => onChange({ quantity })} />
                    <input
                        value={item.unit ?? ''}
                        maxLength={50}
                        disabled={locked || !on}
                        aria-label={t('card.unit')}
                        placeholder={t('card.unit')}
                        onChange={(event) => onChange({ unit: event.target.value || null })}
                        className={cn(WELL, 'w-14')}
                    />
                </div>
                <p className="text-micro text-muted-foreground">
                    {item.alreadyOnList
                        ? <span className="font-medium text-hearth">{t('card.alreadyOnList')}</span>
                        : t(`shopping:categories.${item.category}`, { defaultValue: item.category })}
                    {item.notes && <> · {item.notes}</>}
                </p>
            </div>
        </li>
    );
};

const PantryLine: React.FC<LineProps<CastPantryItemProposal>> = ({ item, on, locked, conflict, onToggle, onChange }) => {
    const { t } = useTranslation(['castSpell', 'pantry']);
    const adding = item.change === 'add';
    return (
        <li className={cn('flex items-start gap-2 py-2', !on && 'opacity-60')}>
            <Tick checked={on} label={item.name} onChange={onToggle} disabled={locked} />
            <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                    {adding ? (
                        <input
                            value={item.name}
                            maxLength={255}
                            disabled={locked || !on}
                            aria-label={t('card.name')}
                            onChange={(event) => onChange({ name: event.target.value })}
                            className={cn(WELL, 'min-w-[8rem] flex-1')}
                        />
                    ) : (
                        <span className="min-w-[7rem] flex-1 py-1.5 text-body font-medium">{item.name}</span>
                    )}
                    {!adding && item.previousQuantity !== null && (
                        // "2 → 0.5": what the pantry holds, what it will hold.
                        <span className="whitespace-nowrap text-caption tabular-nums text-muted-foreground">{item.previousQuantity} →</span>
                    )}
                    <QuantityField value={item.quantity} label={t('card.quantity')} disabled={locked || !on} onChange={(quantity) => onChange({ quantity })} />
                    {adding ? (
                        <input
                            value={item.unit ?? ''}
                            maxLength={50}
                            disabled={locked || !on}
                            aria-label={t('card.unit')}
                            placeholder={t('card.unit')}
                            onChange={(event) => onChange({ unit: event.target.value || null })}
                            className={cn(WELL, 'w-14')}
                        />
                    ) : item.unit && <span className="text-caption text-muted-foreground">{item.unit}</span>}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-micro text-muted-foreground">
                    <span className="rounded-pill border border-hearth/40 px-2 py-0.5 font-medium text-hearth">{t(`card.reasons.${item.reason}`)}</span>
                    {adding && !locked ? (
                        <>
                            <select
                                value={item.location}
                                disabled={!on}
                                aria-label={t('card.where')}
                                onChange={(event) => onChange({ location: event.target.value as CastPantryLocation })}
                                className={cn(WELL, 'w-auto')}
                            >
                                {LOCATIONS.map((location) => <option key={location} value={location}>{t(`pantry:locations.${location}`)}</option>)}
                            </select>
                            <input
                                type="date"
                                value={item.expiresOn ?? ''}
                                disabled={!on}
                                aria-label={t('card.useBy')}
                                title={t('card.useBy')}
                                onChange={(event) => onChange({ expiresOn: event.target.value || null })}
                                className={cn(WELL, 'w-auto')}
                            />
                        </>
                    ) : (
                        <span>{t(`pantry:locations.${item.location}`)}{item.expiresOn && <> · {t('card.useByDay', { day: fullDay(item.expiresOn) })}</>}</span>
                    )}
                </div>
                {conflict && <p className="text-micro font-medium text-destructive">{conflict}</p>}
            </div>
        </li>
    );
};

const LOCK_STATES = ['locked', 'unlocked', 'locking', 'unlocking', 'jammed', 'open', 'opening'];

/** One device: what it is now, what it will be. A single device has nothing to untick. */
const DeviceLine: React.FC<LineProps<CastSmartHomeItemProposal> & { alone: boolean }> = ({ item, on, locked, conflict, alone, onToggle, onChange }) => {
    const { t } = useTranslation(['castSpell', 'smartHome']);
    const DeviceIcon = deviceIcon(item.domain, null, item.name);
    const now = item.climate
        ? item.climate.target === null ? null : `${item.climate.target}°`
        : item.domain === 'lock'
            ? LOCK_STATES.includes(item.state) ? t(`smartHome:locks.${item.state}` as 'smartHome:locks.locked') : item.state
            : item.state === 'on' || item.state === 'off' ? t(`smartHome:states.${item.state}`) : null;
    return (
        <li className={cn('flex items-start gap-2 py-2', !on && 'opacity-60')}>
            {alone
                ? <DeviceIcon className="icon-glow mt-2 h-5 w-5 shrink-0 text-hearth" aria-hidden="true" />
                : <Tick checked={on} label={item.name} onChange={onToggle} disabled={locked} />}
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <span className="min-w-[7rem] flex-1 py-1.5 text-body font-medium">
                        {item.name}
                        {item.room && <span className="ml-1.5 text-caption font-normal text-muted-foreground">{item.room}</span>}
                    </span>
                    {now && item.domain !== 'script' && <span className="whitespace-nowrap text-caption text-muted-foreground">{now} →</span>}
                    <span className="whitespace-nowrap text-caption font-medium text-hearth">{t(`card.device.${deviceVerb(item)}`)}</span>
                    {item.service === 'light/turn_on' && item.dimmable && (
                        <span className="flex items-center gap-1 text-caption text-muted-foreground">
                            <QuantityField
                                value={item.brightnessPct}
                                label={t('card.device.brightness')}
                                disabled={locked || !on}
                                onChange={(brightnessPct) => onChange({ brightnessPct })}
                            />
                            %
                        </span>
                    )}
                    {item.service === 'climate/set_temperature' && (
                        <span className="flex items-center gap-1 text-caption text-muted-foreground">
                            <QuantityField
                                value={item.temperature}
                                label={t('card.device.temperature')}
                                disabled={locked || !on}
                                onChange={(temperature) => onChange({ temperature })}
                            />
                            {item.climate?.unit === 'fahrenheit' ? '°F' : '°C'}
                        </span>
                    )}
                </div>
                {conflict && <p className="text-micro font-medium text-destructive">{conflict}</p>}
            </div>
        </li>
    );
};

// ── The card ─────────────────────────────────────────────────────────────────

/** Errors of the house, which the Smart Home page has words for already. */
const DEVICE_ERRORS: readonly string[] = [
    'home_assistant_offline', 'home_assistant_refused', 'home_assistant_timeout', 'temperature_out_of_range', 'confirmation_required',
];

const errorKey = (code: string): string => {
    if (DEVICE_ERRORS.includes(code)) return `smartHome:errors.${code}`;
    if (code === 'OFFLINE') return 'card.errors.offline';
    if (code === 'cast_conflict') return 'card.errors.conflict';
    if (code === 'invalid_request') return 'card.errors.invalid';
    return 'card.errors.other';
};

/**
 * What Circe offers to change, waiting for a person: every line can be
 * unticked or edited, and only Cast saves it. Once cast or dismissed it
 * shrinks to one line in the conversation.
 */
export const CastCard: React.FC<{ card: CastCardState; onKiosk: boolean }> = ({ card, onKiosk }) => {
    const { t } = useTranslation(['castSpell', 'tasks', 'smartHome']);
    const { updateCard, cast, send, pending, setOpen } = useCastSpell();
    const { proposal, off, status } = card;
    const Icon = ICONS[proposal.kind];
    const locked = status !== 'waiting';
    /** A door: warned about, and confirmed by its own name. */
    const door = proposal.kind === 'smart_home_action' ? proposal.items.find(isLockItem) ?? null : null;
    const doorVerb = door?.service === 'lock/unlock' ? 'unlock' : 'lock';

    if (status === 'cast' || status === 'dismissed') {
        return (
            <div className="spell-card spell-card-done" data-status={status}>
                <p className="flex items-center gap-2.5 text-caption">
                    {status === 'cast'
                        ? <Emblem name="circeRod" className="icon-glow h-5 w-5" />
                        : <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />}
                    <span className={cn('min-w-0 flex-1', status === 'dismissed' ? 'text-muted-foreground' : 'font-medium')}>
                        {status === 'dismissed' ? t('card.dismissed') : card.pendingApproval ? t('card.waitingApproval') : t(`card.done.${proposal.kind}`)}
                    </span>
                    {status === 'cast' && !onKiosk && (
                        <Link
                            to={PAGE_OF[proposal.kind]}
                            onClick={() => setOpen(false)}
                            className="focus-circe-gold -my-2 shrink-0 rounded-input px-2 py-2 font-medium text-hearth underline-offset-2 hover:underline"
                        >
                            {t('card.view')}
                        </Link>
                    )}
                </p>
                {status === 'cast' && proposal.kind === 'smart_home_action' && card.failed && card.failed.length > 0 && (
                    <p role="alert" className="mt-1 text-caption text-warning">
                        {t('card.device.failed', {
                            names: card.failed.map(({ ref }) => proposal.items.find((item) => item.ref === ref)?.name ?? ref).join(', '),
                        })}
                    </p>
                )}
            </div>
        );
    }

    const toggle = (ref: string) =>
        updateCard(proposal.id, { off: off.includes(ref) ? off.filter((other) => other !== ref) : [...off, ref] });

    const conflictOf = (ref: string | null): string | null => {
        const conflict = card.conflicts?.find((candidate) => candidate.ref === ref);
        return conflict ? t(`card.conflicts.${conflict.reason}`) : null;
    };

    const body = (() => {
        switch (proposal.kind) {
            case 'add_shopping_items':
                return (
                    <ul className="divide-y divide-border">
                        {proposal.items.map((item) => (
                            <ShoppingLine
                                key={item.ref}
                                item={item}
                                on={!off.includes(item.ref)}
                                locked={locked}
                                conflict={conflictOf(item.ref)}
                                onToggle={() => toggle(item.ref)}
                                onChange={(change) => updateCard(proposal.id, {
                                    proposal: { ...proposal, items: proposal.items.map((other) => (other.ref === item.ref ? { ...other, ...change } : other)) },
                                })}
                            />
                        ))}
                    </ul>
                );
            case 'update_pantry':
                return (
                    <ul className="divide-y divide-border">
                        {proposal.items.map((item) => (
                            <PantryLine
                                key={item.ref}
                                item={item}
                                on={!off.includes(item.ref)}
                                locked={locked}
                                conflict={conflictOf(item.ref)}
                                onToggle={() => toggle(item.ref)}
                                onChange={(change) => updateCard(proposal.id, {
                                    proposal: { ...proposal, items: proposal.items.map((other) => (other.ref === item.ref ? { ...other, ...change } : other)) },
                                })}
                            />
                        ))}
                    </ul>
                );
            case 'create_calendar_event': {
                const { event } = proposal;
                const change = (next: Partial<typeof event>) => updateCard(proposal.id, { proposal: { ...proposal, event: { ...event, ...next } } });
                const day = event.start.slice(0, 10);
                return (
                    <fieldset disabled={locked} className="space-y-3 pt-2">
                        {/* The day in words first: the quickest way to see that "Saturday" was understood. */}
                        {event.start && (
                            <p className="text-body font-medium text-hearth">
                                {fullDay(day)}
                                {event.allDay
                                    ? event.end && event.end.slice(0, 10) !== day && <> – {fullDay(event.end.slice(0, 10))}</>
                                    : <>, {formatTime(event.start)}{event.end && <> – {event.end.slice(0, 10) === day ? formatTime(event.end) : formatDateTime(event.end)}</>}</>}
                            </p>
                        )}
                        <Labelled label={t('card.title')}>
                            <input value={event.title} maxLength={255} onChange={(e) => change({ title: e.target.value })} className={cn(WELL, 'w-full')} />
                        </Labelled>
                        {/* A label, so that tapping the words ticks the box too. */}
                        <label className="flex w-fit items-center gap-2 text-caption">
                            <Tick
                                checked={event.allDay}
                                label={t('card.allDay')}
                                disabled={locked}
                                onChange={() => change(event.allDay
                                    ? { allDay: false, start: `${day}T09:00`, end: `${day}T10:00` }
                                    : { allDay: true, start: `${day}T00:00`, end: `${(event.end ?? event.start).slice(0, 10)}T23:59` })}
                            />
                            <span aria-hidden="true">{t('card.allDay')}</span>
                        </label>
                        <div className={cn('grid gap-3', event.allDay && 'grid-cols-2')}>
                            <DatePicker
                                label={t('card.starts')}
                                type={event.allDay ? 'date' : 'datetime-local'}
                                value={event.allDay ? day : event.start}
                                onChange={(value) => {
                                    if (!value) return;
                                    if (event.allDay) {
                                        const end = (event.end ?? event.start).slice(0, 10);
                                        change({ start: `${value}T00:00`, end: `${end < value ? value : end}T23:59` });
                                    } else {
                                        // Moved past its end: the event keeps its length.
                                        const length = event.end ? Date.parse(event.end) - Date.parse(event.start) : 0;
                                        const moved = new Date(Date.parse(value) + (length > 0 ? length : 3_600_000));
                                        const pad = (n: number) => String(n).padStart(2, '0');
                                        change({
                                            start: value,
                                            end: event.end === null ? null
                                                : `${moved.getFullYear()}-${pad(moved.getMonth() + 1)}-${pad(moved.getDate())}T${pad(moved.getHours())}:${pad(moved.getMinutes())}`,
                                        });
                                    }
                                }}
                            />
                            <DatePicker
                                label={t('card.ends')}
                                type={event.allDay ? 'date' : 'datetime-local'}
                                value={event.allDay ? (event.end ?? event.start).slice(0, 10) : event.end ?? ''}
                                min={day}
                                onChange={(value) => change({ end: event.allDay ? `${value || day}T23:59` : value || null })}
                            />
                        </div>
                        <Labelled label={t('card.location')}>
                            <input value={event.location ?? ''} maxLength={255} onChange={(e) => change({ location: e.target.value || null })} className={cn(WELL, 'w-full')} />
                        </Labelled>
                        <Labelled label={t('card.notes')}>
                            <textarea value={event.notes ?? ''} maxLength={2000} rows={2} onChange={(e) => change({ notes: e.target.value || null })} className={cn(WELL, 'w-full resize-none py-2')} />
                        </Labelled>
                    </fieldset>
                );
            }
            case 'create_task': {
                const { task } = proposal;
                const change = (next: Partial<typeof task>) => updateCard(proposal.id, { proposal: { ...proposal, task: { ...task, ...next } } });
                return (
                    <fieldset disabled={locked} className="space-y-3 pt-2">
                        <Labelled label={t('card.title')}>
                            <input value={task.title} maxLength={255} onChange={(e) => change({ title: e.target.value })} className={cn(WELL, 'w-full')} />
                        </Labelled>
                        <div className="grid grid-cols-2 gap-3">
                            <DatePicker label={t('card.due')} value={task.dueDate ?? ''} onChange={(value) => change({ dueDate: value || null })} />
                            <div>
                                <span className="mb-1.5 block text-caption font-medium">{t('card.priority')}</span>
                                <Select
                                    value={task.priority ?? ''}
                                    onValueChange={(value) => change({ priority: (value || null) as CastTaskPriority | null })}
                                    options={[{ value: '', label: t('card.noPriority') }, ...PRIORITIES.map((value) => ({ value, label: t(`tasks:priorities.${value}`) }))]}
                                />
                            </div>
                        </div>
                        <Labelled label={t('card.notes')}>
                            <textarea value={task.notes ?? ''} maxLength={2000} rows={2} onChange={(e) => change({ notes: e.target.value || null })} className={cn(WELL, 'w-full resize-none py-2')} />
                        </Labelled>
                    </fieldset>
                );
            }
            case 'complete_task':
                return (
                    <p className="pt-2 text-body font-medium">
                        {proposal.completion.title}
                        {proposal.completion.dueDate && (
                            <span className="block text-caption font-normal text-muted-foreground">{t('card.dueDay', { day: fullDay(proposal.completion.dueDate) })}</span>
                        )}
                    </p>
                );
            case 'save_favourite_beach':
                return (
                    <BeachFields
                        beach={proposal.beach}
                        locked={locked}
                        onChange={(change) => updateCard(proposal.id, { proposal: { ...proposal, beach: { ...proposal.beach, ...change } } })}
                    />
                );
            case 'remove_favourite_beach':
                return (
                    <p className="pt-2 text-body font-medium">
                        {proposal.removal.name}
                        {proposal.removal.region && <span className="ml-1.5 text-caption font-normal text-muted-foreground">{proposal.removal.region}</span>}
                        <span className="block text-caption font-normal text-muted-foreground">{t('card.beach.removeHint')}</span>
                    </p>
                );
            case 'smart_home_action':
                return (
                    <>
                        <ul className="divide-y divide-border">
                            {proposal.items.map((item) => (
                                <DeviceLine
                                    key={item.ref}
                                    item={item}
                                    on={!off.includes(item.ref)}
                                    locked={locked}
                                    alone={proposal.items.length === 1}
                                    conflict={conflictOf(item.ref)}
                                    onToggle={() => toggle(item.ref)}
                                    onChange={(change) => updateCard(proposal.id, {
                                        proposal: { ...proposal, items: proposal.items.map((other) => (other.ref === item.ref ? { ...other, ...change } : other)) },
                                    })}
                                />
                            ))}
                        </ul>
                        {door && (
                            <div className="spell-security" data-door={doorVerb}>
                                <p className="flex items-center gap-2 text-caption font-bold">
                                    <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
                                    {t('card.device.security')}
                                </p>
                                <p className="mt-1 text-caption text-foreground">{t(`card.device.warn_${doorVerb}`, { name: door.name })}</p>
                            </div>
                        )}
                    </>
                );
            case 'create_note': {
                const { note } = proposal;
                const change = (next: Partial<typeof note>) => updateCard(proposal.id, { proposal: { ...proposal, note: { ...note, ...next } } });
                return (
                    <fieldset disabled={locked} className="space-y-3 pt-2">
                        <Labelled label={t('card.note.words')}>
                            <textarea
                                value={note.content}
                                maxLength={MAX_NOTE_LENGTH}
                                rows={3}
                                onChange={(e) => change({ content: e.target.value })}
                                className={cn(WELL, 'w-full resize-none py-2')}
                            />
                        </Labelled>
                        <p className="text-micro text-muted-foreground">{t('card.note.signed')}</p>
                        <label className="flex w-fit items-center gap-2 text-caption">
                            <Tick
                                checked={note.pinToKiosk}
                                label={t('card.note.pin')}
                                disabled={locked}
                                onChange={() => change({ pinToKiosk: !note.pinToKiosk })}
                            />
                            <span aria-hidden="true">{t('card.note.pin')}</span>
                        </label>
                    </fieldset>
                );
            }
        }
    })();

    const wholeCard = conflictOf(null);
    const stale = Boolean(card.conflicts?.length);

    return (
        <section className="spell-card" data-door={door ? doorVerb : undefined} aria-label={t(`card.titles.${proposal.kind}`)}>
            <h3 className="flex items-center gap-2.5 font-serif text-[0.95rem] font-semibold leading-tight">
                <Icon className="icon-glow h-5 w-5 shrink-0 text-hearth" />
                {t(`card.titles.${proposal.kind}`)}
            </h3>
            {body}
            {card.error && (
                <p role="alert" className="mt-3 text-caption text-destructive">{wholeCard ?? t(errorKey(card.error))}</p>
            )}
            <div className="mt-4 flex items-center justify-end gap-2">
                <button
                    type="button"
                    disabled={locked}
                    onClick={() => updateCard(proposal.id, { status: 'dismissed', error: undefined, conflicts: undefined })}
                    className="btn-nexus btn-ghost focus-circe-gold h-11 px-4 text-caption"
                >
                    {t('card.dismiss')}
                </button>
                {stale ? (
                    // The household moved on: a new card, from what it holds now.
                    <button
                        type="button"
                        disabled={pending}
                        onClick={() => {
                            updateCard(proposal.id, { status: 'dismissed', error: undefined, conflicts: undefined });
                            send(t('card.refreshAsk'));
                        }}
                        className="btn-nexus btn-circe-gold focus-circe-gold h-11 px-5 text-caption font-bold"
                    >
                        {t('card.refresh')}
                    </button>
                ) : (
                    <button
                        type="button"
                        disabled={locked || toAction(card) === null}
                        onClick={() => cast(proposal.id)}
                        className="btn-nexus btn-circe-gold focus-circe-gold h-11 px-6 font-serif text-caption font-bold tracking-wide disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {status === 'casting' && <Loader2 className="h-4 w-4 animate-spin" />}
                        {door ? t(`card.device.confirm_${doorVerb}`) : t('card.cast')}
                    </button>
                )}
            </div>
        </section>
    );
};

export default CastCard;
