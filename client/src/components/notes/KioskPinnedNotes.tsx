import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ImageIcon, Link2, PinOff, Undo2 } from 'lucide-react';
import { useWebSocketUpdates } from '../../hooks/useWebSocketUpdates';
import { fetchPinnedNotes, pinNote, type PinnedNote, type PinnedNotesResponse } from '../../lib/sharedNotes';
import { SECTION_EMBLEMS } from '../../design/sectionEmblems';
import { cn } from '../../lib/utils';
import { Emblem } from '../ui/Emblem';
import { MemberBadge } from './MemberBadge';

// The wall Kiosk's Pinned Notes: the Shared Notes someone pinned (Posts page,
// Cast a Spell), most recently pinned first, each signed with its author's
// D / M badge. Live over the WebSocket. Tapping "Take down" waits five
// seconds with an Undo, like the Kiosk's other taps, then unpins it for every
// screen. The card folds away when nothing is pinned. In the night quiet hours
// it stays (a note may be what someone gets up for) with its light turned low.
// One glass card; the notes inside are plain inset fills, never glass on glass.

const UNDO_MS = 5_000;

export interface PinnedNotesState {
    data: PinnedNotesResponse | null;
    /** Notes taken down on this screen and still within their Undo. */
    leaving: PinnedNote[];
    takeDown: (note: PinnedNote) => void;
    undo: (id: string) => void;
}

/** The Kiosk's pinned notes, kept live. Off when the card is switched off. */
export const usePinnedNotes = (enabled: boolean): PinnedNotesState => {
    const [data, setData] = useState<PinnedNotesResponse | null>(null);
    const [leaving, setLeaving] = useState<PinnedNote[]>([]);
    const timers = useRef(new Map<string, number>());

    const load = useCallback(async () => {
        if (!enabled) return;
        try {
            setData(await fetchPinnedNotes());
        } catch {
            // Offline: the wall keeps what it showed.
        }
    }, [enabled]);

    useEffect(() => { void load(); }, [load]);
    useWebSocketUpdates('posts', () => { void load(); });
    // A slow refresh as well, for a wall left on for days.
    useEffect(() => {
        if (!enabled) return undefined;
        const interval = window.setInterval(() => { void load(); }, 5 * 60_000);
        return () => window.clearInterval(interval);
    }, [enabled, load]);

    const commit = useCallback((id: string) => {
        timers.current.delete(id);
        setLeaving((current) => current.filter((note) => note.id !== id));
        setData((current) => (current ? { ...current, notes: current.notes.filter((note) => note.id !== id), total: Math.max(0, current.total - 1) } : current));
        pinNote(id, false).catch(() => undefined).finally(() => { void load(); });
    }, [load]);

    // Leaving the Kiosk within the five seconds still takes them down.
    useEffect(() => () => {
        for (const [id, timer] of timers.current) {
            window.clearTimeout(timer);
            void pinNote(id, false).catch(() => undefined);
        }
    }, []);

    const takeDown = useCallback((note: PinnedNote) => {
        if (timers.current.has(note.id)) return;
        setLeaving((current) => [...current, note]);
        timers.current.set(note.id, window.setTimeout(() => commit(note.id), UNDO_MS));
    }, [commit]);

    const undo = useCallback((id: string) => {
        window.clearTimeout(timers.current.get(id));
        timers.current.delete(id);
        setLeaving((current) => current.filter((note) => note.id !== id));
    }, []);

    return { data, leaving, takeDown, undo };
};

/** Whether the card has anything to show. */
export const hasPinnedNotes = ({ data, leaving }: PinnedNotesState): boolean =>
    leaving.length > 0 || (data?.notes.length ?? 0) > 0;

const hostOf = (url: string): string => {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return url;
    }
};

export const KioskPinnedNotes: React.FC<{ state: PinnedNotesState; quiet?: boolean; className?: string }> = ({ state, quiet = false, className }) => {
    const { t } = useTranslation(['kiosk', 'notes']);
    const { data, leaving, takeDown, undo } = state;
    if (!hasPinnedNotes(state)) return null;

    const ageOf = (iso: string): string => {
        const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
        if (!Number.isFinite(minutes) || minutes < 1) return t('notes:age.now');
        if (minutes < 60) return t('notes:age.minutes', { count: minutes });
        const hours = Math.floor(minutes / 60);
        if (hours < 24) return t('notes:age.hours', { count: hours });
        return t('notes:age.days', { count: Math.floor(hours / 24) });
    };

    const shown = (data?.notes ?? []).filter((note) => !leaving.some((gone) => gone.id === note.id));
    const more = Math.max(0, (data?.total ?? 0) - (data?.notes.length ?? 0));

    return (
        <section
            className={cn('pinned-notes glass-card p-6 lg:p-8', className)}
            data-quiet={quiet ? 'true' : undefined}
            aria-label={t('kiosk:pinned.title')}
        >
            <h2 className="mb-5 flex items-center gap-3 font-serif text-h1">
                <Emblem name={SECTION_EMBLEMS['/posts']} className={cn('h-8 w-8', !quiet && 'icon-glow')} />
                {t('kiosk:pinned.title')}
            </h2>

            {leaving.map((note) => (
                <div key={`gone-${note.id}`} role="status" className="mb-3 flex items-center gap-3 rounded-input bg-success/10 px-3 py-2.5 text-success">
                    <Check className="h-5 w-5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{t('kiosk:pinned.takenDown')} · <span className="line-through">{note.content ?? t('kiosk:pinned.photo')}</span></span>
                    <button
                        type="button"
                        onClick={() => undo(note.id)}
                        className="focus-circe-gold flex min-h-11 shrink-0 items-center gap-1.5 rounded-input px-2.5 text-caption font-medium underline-offset-2 active:underline"
                    >
                        <Undo2 className="h-4 w-4" aria-hidden="true" /> {t('kiosk:undo')}
                    </button>
                </div>
            ))}

            {shown.length > 0 && (
                <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {shown.map((note) => (
                        <li
                            key={note.id}
                            className="pinned-note"
                            style={note.author.color ? ({ '--member': note.author.color } as React.CSSProperties) : undefined}
                            data-tone={note.author.color ? 'member' : 'hearth'}
                        >
                            {note.content && (
                                <p className="pinned-note-words line-clamp-6 whitespace-pre-wrap break-words">{note.content}</p>
                            )}
                            {note.imageUrl && (
                                note.content
                                    ? <p className="mt-2 flex items-center gap-1.5 text-caption text-muted-foreground"><ImageIcon className="h-4 w-4" aria-hidden="true" />{t('kiosk:pinned.photo')}</p>
                                    : <img src={note.imageUrl} alt={t('kiosk:pinned.photo')} className="max-h-48 w-full rounded-input object-cover" />
                            )}
                            {note.linkUrl && (
                                <p className="mt-2 flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
                                    <Link2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                                    <span className="truncate">{hostOf(note.linkUrl)}</span>
                                </p>
                            )}
                            <div className="mt-auto flex items-center gap-3 pt-4">
                                <MemberBadge name={note.author.name} initial={note.author.initial} color={note.author.color} size="md" />
                                <p className="min-w-0 flex-1 text-caption leading-snug text-muted-foreground">
                                    <span className="block truncate font-semibold text-foreground">{note.author.name}</span>
                                    <span className="block truncate">
                                        {ageOf(note.createdAt)}
                                        {note.pinnedBy && <> · {t('kiosk:pinned.pinnedBy', { name: note.pinnedBy.name })}</>}
                                    </span>
                                </p>
                                <button
                                    type="button"
                                    onClick={() => takeDown(note)}
                                    aria-label={t('kiosk:pinned.unpinNote')}
                                    className="focus-circe-gold flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-caption font-medium text-muted-foreground transition-colors hover:text-foreground active:bg-surface-2"
                                >
                                    <PinOff className="h-5 w-5" aria-hidden="true" />
                                    <span className="hidden md:inline">{t('kiosk:pinned.unpin')}</span>
                                </button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}

            {more > 0 && <p className="mt-4 text-caption text-muted-foreground">{t('kiosk:pinned.more', { count: more })}</p>}
        </section>
    );
};

export default KioskPinnedNotes;
