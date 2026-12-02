import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, ArrowDown, ArrowUp, ChevronDown, Lightbulb, Pin, Plug, Search } from 'lucide-react';
import type {
    SmartHomeDiscovery,
    SmartHomeDomain,
    SmartHomeEntity,
    SmartHomeEntityUpdate,
    SmartHomeSnapshot,
    SmartHomeState,
} from '@openfamily/shared';
import { Button, Card, CardContent, useToast } from '../ui';
import { useAuth } from '../../contexts/AuthContext';
import { useWebSocketUpdates } from '../../hooks/useWebSocketUpdates';
import { api } from '../../lib/api';
import { byRoom, displayName, type SmartHomeRoom } from '../../lib/smartHomeState';
import { cn } from '../../lib/utils';
import { Segmented, Switch } from '../app/SettingsControls';
import { deviceIcon, stateText } from './deviceLook';

const DOMAINS: readonly SmartHomeDomain[] = ['light', 'switch', 'scene', 'script', 'lock', 'binary_sensor', 'camera', 'climate'];
/** A busy house has hundreds of sensors: shown a page at a time. */
const PAGE = 40;
/** Past this, the rooms start folded: a page of switches is no use to anyone. */
const UNFOLDED = 8;
const ROOMS_LIST = 'smart-home-rooms';

type Tab = 'chosen' | 'all';
type Answer<T> = { success: boolean; data: T };

/** A device as the picker lists it: chosen, or only known to Home Assistant. */
interface Row { entityId: string; domain: SmartHomeDomain; state: SmartHomeState | null; chosen: SmartHomeEntity | null }

const nameOf = (row: Row): string => (row.chosen ? displayName(row.chosen) : row.state?.name ?? row.entityId);

/**
 * Settings > Smart Home: which Home Assistant devices Circe shows, their names
 * and rooms, their order, and which are pinned to the Kiosk. Parents choose;
 * every change is saved at once and reaches the other screens live.
 */
const SmartHomeSettingsCard: React.FC<{ isParent: boolean }> = ({ isParent }) => {
    const { t } = useTranslation(['smartHome', 'household', 'common']);
    const { isModuleEnabled } = useAuth();
    const { showToast } = useToast();
    const { hash } = useLocation();
    const card = useRef<HTMLDivElement>(null);
    const [snapshot, setSnapshot] = useState<SmartHomeSnapshot | null>(null);
    const [known, setKnown] = useState<SmartHomeState[]>([]);
    const [tab, setTab] = useState<Tab | null>(null);
    const [search, setSearch] = useState('');
    const [domain, setDomain] = useState<SmartHomeDomain | null>(null);
    const [limit, setLimit] = useState(PAGE);
    const [newRoom, setNewRoom] = useState('');
    /** Rooms opened or closed by hand, by name. */
    const [folded, setFolded] = useState<Readonly<Record<string, boolean>>>({});

    // Only the answer to the latest request is shown.
    const latest = useRef(0);
    const load = useCallback(async () => {
        latest.current += 1;
        const request = latest.current;
        try {
            const [chosen, discovery] = await Promise.all([
                api.get<Answer<SmartHomeSnapshot>>('/api/smart-home'),
                isParent ? api.get<Answer<SmartHomeDiscovery>>('/api/smart-home/discover') : null,
            ]);
            if (request !== latest.current) return;
            setSnapshot(chosen.data);
            if (discovery) setKnown(discovery.data.states);
            // The first visit starts where there is something to do.
            setTab((current) => current ?? (isParent && chosen.data.entities.length === 0 ? 'all' : 'chosen'));
        } catch {
            // Leave what is shown; the next update retries.
        }
    }, [isParent]);
    useEffect(() => { void load(); }, [load]);
    useWebSocketUpdates('smart-home', () => void load());

    // "Choose devices" on the Smart Home page lands here.
    const loaded = snapshot !== null;
    useEffect(() => {
        if (hash === '#smart-home' && loaded) card.current?.scrollIntoView({ block: 'start' });
    }, [hash, loaded]);

    /** Shown at once; the server's answer is the list that counts. */
    const save = async (preview: (entities: SmartHomeEntity[]) => SmartHomeEntity[], request: () => Promise<Answer<SmartHomeSnapshot>>) => {
        latest.current += 1;
        const turn = latest.current;
        setSnapshot((current) => current && { ...current, entities: preview(current.entities) });
        try {
            const answer = await request();
            if (turn === latest.current) setSnapshot(answer.data);
        } catch (error) {
            const full = error instanceof Error && error.message === 'too_many_entities';
            showToast({ title: t(full ? 'smartHome:settings.tooMany' : 'smartHome:settings.saveError') });
            void load();
        }
    };

    const path = (entityId: string) => `/api/smart-home/entities/${encodeURIComponent(entityId)}`;
    const change = (entityId: string, update: SmartHomeEntityUpdate) => void save(
        (entities) => entities.map((entity) => (entity.entityId === entityId ? { ...entity, ...update } : entity)),
        () => api.put(path(entityId), update)
    );
    const toggle = (row: Row, shown: boolean) => {
        if (!shown) {
            void save((entities) => entities.filter((entity) => entity.entityId !== row.entityId), () => api.delete(path(row.entityId)));
            return;
        }
        const room = newRoom.trim() || null;
        void save(
            (entities) => [...entities, {
                entityId: row.entityId, domain: row.domain, label: null, room, pinToKiosk: false, displayOrder: entities.length, state: row.state,
            }],
            () => api.put(path(row.entityId), { room })
        );
    };

    const entities = useMemo(() => snapshot?.entities ?? [], [snapshot]);
    const rooms = useMemo(() => byRoom(entities), [entities]);
    const reorder = (next: SmartHomeRoom[]) => {
        const order = next.flatMap((room) => room.entities);
        void save(() => order, () => api.put('/api/smart-home/order', { entityIds: order.map(({ entityId }) => entityId) }));
    };
    const moveRoom = (index: number, by: 1 | -1) => {
        const next = [...rooms];
        [next[index], next[index + by]] = [next[index + by], next[index]];
        reorder(next);
    };
    const moveDevice = (roomIndex: number, index: number, by: 1 | -1) => reorder(rooms.map((room, at) => {
        if (at !== roomIndex) return room;
        const next = [...room.entities];
        [next[index], next[index + by]] = [next[index + by], next[index]];
        return { ...room, entities: next };
    }));

    const matches = useMemo(() => {
        const words = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
        return (row: Row) => {
            if (domain && row.domain !== domain) return false;
            const text = `${nameOf(row)} ${row.state?.name ?? ''} ${row.entityId} ${row.chosen?.room ?? ''}`.toLocaleLowerCase();
            return words.every((word) => text.includes(word));
        };
    }, [search, domain]);
    const filtering = search.trim() !== '' || domain !== null;
    const asRow = (entity: SmartHomeEntity): Row => ({ entityId: entity.entityId, domain: entity.domain, state: entity.state, chosen: entity });

    const everything = useMemo<Row[]>(() => {
        const chosen = new Map(entities.map((entity) => [entity.entityId, entity]));
        return known.map((state) => ({ entityId: state.entityId, domain: state.domain, state, chosen: chosen.get(state.entityId) ?? null }));
    }, [entities, known]);
    const found = useMemo(() => everything.filter(matches), [everything, matches]);

    const connection = snapshot?.status.connection;
    const disabled = !isParent;
    const row = (item: Row, move?: RowProps['move']) => (
        <DeviceRow key={item.entityId} row={item} disabled={disabled} onToggle={(shown) => toggle(item, shown)} onChange={(update) => change(item.entityId, update)} move={move} />
    );

    return (
        <div ref={card} id="smart-home" className="scroll-mt-24">
            <Card>
                <CardContent className="p-6">
                    <div className="flex items-start gap-4">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-card bg-primary-soft text-primary">
                            <Lightbulb className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                            <h3 className="text-caption font-semibold text-foreground">{t('smartHome:settings.title')}</h3>
                            <p className="mt-1 text-micro text-muted-foreground">{t('smartHome:settings.subtitle')}</p>
                            {connection && connection !== 'unconfigured' && (
                                <p className="mt-2 flex items-center gap-2 text-micro text-muted-foreground">
                                    <span className={cn('h-2 w-2 rounded-full', connection === 'online' ? 'bg-success' : connection === 'connecting' ? 'bg-hearth' : 'bg-danger')} aria-hidden="true" />
                                    {t(`smartHome:connection.${connection}`)}
                                </p>
                            )}
                            {!isParent && (
                                <p className="mt-3 flex items-center gap-1 text-micro text-muted-foreground">
                                    <AlertCircle className="h-4 w-4 shrink-0" />
                                    {t('household:parentOnly')}
                                </p>
                            )}
                        </div>
                    </div>

                    {connection === 'unconfigured' && (
                        <div className="mt-4 sm:pl-14">
                            <p className="text-caption text-muted-foreground">{t('smartHome:empty.unconfigured.text')}</p>
                            {isParent && isModuleEnabled('integrations') && (
                                <Link to="/integrations">
                                    <Button variant="secondary" size="sm" className="mt-3"><Plug className="mr-2 h-4 w-4" />{t('smartHome:empty.connect')}</Button>
                                </Link>
                            )}
                        </div>
                    )}

                    {connection && (connection !== 'unconfigured' || entities.length > 0) && (
                        <div className="mt-5 space-y-4">
                            {isParent && (
                                <Segmented<Tab>
                                    label={t('smartHome:settings.title')}
                                    value={tab ?? 'chosen'}
                                    onChange={(next) => { setTab(next); setLimit(PAGE); }}
                                    options={[
                                        { value: 'chosen', label: t('smartHome:settings.tabs.chosen', { number: entities.length }) },
                                        { value: 'all', label: t('smartHome:settings.tabs.all', { number: known.length }) },
                                    ]}
                                />
                            )}

                            <div className="relative">
                                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                                <input
                                    type="search"
                                    value={search}
                                    onChange={(event) => { setSearch(event.target.value); setLimit(PAGE); }}
                                    placeholder={t('smartHome:settings.search')}
                                    aria-label={t('smartHome:settings.search')}
                                    className="input-nexus w-full pl-9"
                                />
                            </div>
                            <div className="flex flex-wrap gap-2" role="group" aria-label={t('smartHome:settings.kinds')}>
                                {[null, ...DOMAINS].map((option) => (
                                    <button
                                        key={option ?? 'every'}
                                        type="button"
                                        aria-pressed={domain === option}
                                        onClick={() => { setDomain(option); setLimit(PAGE); }}
                                        className={cn(
                                            'focus-circe-gold min-h-10 rounded-pill border px-3.5 text-caption font-medium transition-colors',
                                            domain === option ? 'border-hearth/60 bg-hearth/10 text-hearth' : 'border-border text-muted-foreground hover:text-foreground'
                                        )}
                                    >
                                        {option ? t(`smartHome:domains.${option}`) : t('common:labels.all')}
                                    </button>
                                ))}
                            </div>

                            <datalist id={ROOMS_LIST}>
                                {rooms.map((room) => room.name && <option key={room.name} value={room.name} />)}
                            </datalist>

                            {tab === 'all' && isParent ? (
                                <>
                                    <label className="block sm:max-w-sm">
                                        <span className="mb-1.5 block text-caption font-medium text-foreground">{t('smartHome:settings.newRoom')}</span>
                                        <input value={newRoom} maxLength={60} list={ROOMS_LIST} onChange={(event) => setNewRoom(event.target.value)} placeholder={t('smartHome:settings.roomPlaceholder')} className="input-nexus w-full" />
                                        <span className="mt-1 block text-micro text-muted-foreground">{t('smartHome:settings.newRoomHint')}</span>
                                    </label>
                                    {found.length === 0 ? (
                                        <p className="py-4 text-center text-caption text-muted-foreground">
                                            {t(known.length === 0 ? 'smartHome:settings.nothingFound' : 'smartHome:settings.noMatch')}
                                        </p>
                                    ) : (
                                        <ul className="divide-y divide-border">{found.slice(0, limit).map((item) => row(item))}</ul>
                                    )}
                                    {found.length > limit && (
                                        <Button type="button" variant="secondary" size="sm" onClick={() => setLimit(limit + PAGE)}>
                                            {t('smartHome:settings.more', { number: found.length - limit })}
                                        </Button>
                                    )}
                                </>
                            ) : filtering ? (
                                <ChosenMatches rows={entities.map(asRow).filter(matches)} render={row} empty={t('smartHome:settings.noMatch')} />
                            ) : entities.length === 0 ? (
                                <p className="py-4 text-center text-caption text-muted-foreground">{t('smartHome:empty.nothingChosen.text')}</p>
                            ) : rooms.map((room, roomIndex) => {
                                const key = room.name ?? '';
                                const closed = folded[key] ?? entities.length > UNFOLDED;
                                return (
                                <section key={key}>
                                    <div className="flex items-center gap-2 border-b border-border">
                                        <h4 className="min-w-0 flex-1 font-serif text-title text-foreground">
                                            <button
                                                type="button"
                                                aria-expanded={!closed}
                                                onClick={() => setFolded({ ...folded, [key]: !closed })}
                                                className="focus-circe-gold flex min-h-11 w-full items-center gap-2 rounded-input text-left"
                                            >
                                                <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', closed && '-rotate-90')} aria-hidden="true" />
                                                <span className="min-w-0 truncate">{room.name ?? t('smartHome:page.noRoom')}</span>
                                                <span className="shrink-0 font-sans text-caption text-muted-foreground">{room.entities.length}</span>
                                            </button>
                                        </h4>
                                        {/* Devices without a room are always last. */}
                                        {room.name !== null && !disabled && (
                                            <MoveButtons
                                                name={room.name}
                                                up={roomIndex > 0 ? () => moveRoom(roomIndex, -1) : undefined}
                                                down={rooms[roomIndex + 1]?.name ? () => moveRoom(roomIndex, 1) : undefined}
                                            />
                                        )}
                                    </div>
                                    {!closed && (
                                        <ul className="divide-y divide-border">
                                            {room.entities.map((entity, index) => row(asRow(entity), disabled ? undefined : {
                                                up: index > 0 ? () => moveDevice(roomIndex, index, -1) : undefined,
                                                down: index < room.entities.length - 1 ? () => moveDevice(roomIndex, index, 1) : undefined,
                                            }))}
                                        </ul>
                                    )}
                                </section>
                                );
                            })}

                            <p className="rounded-input border border-border bg-surface-2/40 px-3 py-2.5 text-micro text-muted-foreground">{t('smartHome:settings.lockHint')}</p>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    );
};

const ChosenMatches: React.FC<{ rows: Row[]; render: (row: Row) => React.ReactNode; empty: string }> = ({ rows, render, empty }) => (
    rows.length === 0
        ? <p className="py-4 text-center text-caption text-muted-foreground">{empty}</p>
        : <ul className="divide-y divide-border">{rows.map((row) => render(row))}</ul>
);

interface Moves { up?: () => void; down?: () => void }

const MoveButtons: React.FC<Moves & { name: string }> = ({ name, up, down }) => {
    const { t } = useTranslation('smartHome');
    const look = 'focus-circe-gold flex h-10 w-10 items-center justify-center rounded-input text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-30';
    return (
        <span className="flex shrink-0">
            <button type="button" className={look} disabled={!up} onClick={up} aria-label={t('settings.moveUp', { name })}><ArrowUp className="h-4 w-4" /></button>
            <button type="button" className={look} disabled={!down} onClick={down} aria-label={t('settings.moveDown', { name })}><ArrowDown className="h-4 w-4" /></button>
        </span>
    );
};

// ── One device ───────────────────────────────────────────────────────────────

interface RowProps {
    row: Row;
    disabled: boolean;
    onToggle: (shown: boolean) => void;
    onChange: (update: SmartHomeEntityUpdate) => void;
    move?: Moves;
}

const DeviceRow: React.FC<RowProps> = ({ row, disabled, onToggle, onChange, move }) => {
    const { t } = useTranslation('smartHome');
    const [open, setOpen] = useState(false);
    const { chosen, state, entityId } = row;
    const name = nameOf(row);
    const Icon = deviceIcon(row.domain, state, name);
    const pill = 'focus-circe-gold inline-flex min-h-10 items-center gap-1.5 rounded-pill border px-3.5 text-caption font-medium transition-colors disabled:opacity-60';
    return (
        <li className="py-3">
            <div className="flex items-center gap-3">
                <Icon className={cn('h-5 w-5 shrink-0', chosen ? 'text-hearth' : 'text-muted-foreground')} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                    <p className="break-words text-body font-semibold leading-tight text-foreground">{name}</p>
                    <p className="mt-0.5 break-all text-micro text-muted-foreground">
                        {[chosen?.label ? state?.name : null, entityId, stateText(state, name, t)].filter(Boolean).join(' · ')}
                    </p>
                </div>
                <Switch checked={chosen !== null} disabled={disabled} label={t('settings.show', { name })} onChange={onToggle} />
            </div>
            {chosen && (
                <div className="mt-2 flex flex-wrap items-center gap-2 pl-8">
                    <button
                        type="button"
                        aria-pressed={chosen.pinToKiosk}
                        disabled={disabled}
                        onClick={() => onChange({ pinToKiosk: !chosen.pinToKiosk })}
                        className={cn(pill, chosen.pinToKiosk ? 'border-hearth/60 bg-hearth/10 text-hearth' : 'border-border text-muted-foreground hover:text-foreground')}
                    >
                        <Pin className={cn('h-4 w-4', chosen.pinToKiosk && 'fill-current')} aria-hidden="true" />
                        {t('settings.pin')}
                    </button>
                    {!disabled && (
                        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(pill, 'border-border text-muted-foreground hover:text-foreground')}>
                            {t('settings.edit')}
                            <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
                        </button>
                    )}
                    {move && <span className="ml-auto"><MoveButtons name={name} {...move} /></span>}
                </div>
            )}
            {chosen && open && !disabled && (
                <div className="mt-3 grid gap-3 pl-8 sm:grid-cols-2">
                    <SavedInput label={t('settings.label')} value={chosen.label} max={80} placeholder={state?.name ?? ''} onSave={(label) => onChange({ label })} />
                    <SavedInput label={t('settings.room')} value={chosen.room} max={60} placeholder={t('settings.roomPlaceholder')} list={ROOMS_LIST} onSave={(room) => onChange({ room })} />
                </div>
            )}
        </li>
    );
};

/** Saved when it is left, or on Enter. Blank is none. */
const SavedInput: React.FC<{
    label: string;
    value: string | null;
    max: number;
    placeholder: string;
    list?: string;
    onSave: (value: string | null) => void;
}> = ({ label, value, max, placeholder, list, onSave }) => {
    const [draft, setDraft] = useState(value ?? '');
    useEffect(() => setDraft(value ?? ''), [value]);
    return (
        <label className="block">
            <span className="mb-1.5 block text-caption font-medium text-foreground">{label}</span>
            <input
                value={draft}
                maxLength={max}
                placeholder={placeholder}
                list={list}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                onBlur={() => {
                    const next = draft.trim() || null;
                    if (next !== value) onSave(next);
                    else setDraft(value ?? '');
                }}
                className="input-nexus w-full"
            />
        </label>
    );
};

export default SmartHomeSettingsCard;
