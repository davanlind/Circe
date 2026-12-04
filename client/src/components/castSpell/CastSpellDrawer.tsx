import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useTranslation } from 'react-i18next';
import { Eraser, Mic, MicOff, RotateCcw, SendHorizontal, Volume2, VolumeX, X } from 'lucide-react';
import { useCastSpell } from '../../contexts/CastSpellContext';
import { canSpeak, speak, stopSpeaking, unlockSpeech, useSpeechInput } from '../../hooks/useSpeech';
import { MAX_MESSAGE_LENGTH, type ConversationEntry } from '../../lib/castSpell';
import { cn } from '../../lib/utils';
import { Emblem } from '../ui/Emblem';
import { CastCard } from './CastCard';
import { SpellText } from './SpellText';

const EXAMPLES = ['butterChicken', 'useUp', 'event', 'note', 'beach', 'lights'] as const;

/** The wall display puts the conversation away by itself, so that its screensaver and quiet hours come back. */
const KIOSK_IDLE_MS = 3 * 60_000;

/**
 * How much of the screen the on-screen keyboard covers. A fixed sheet stays
 * under the keyboard on iPhones and in Chrome on Android: only the visual
 * viewport knows about it.
 */
const useKeyboard = (active: boolean): { covered: number; visible: number | null } => {
    const [state, setState] = useState<{ covered: number; visible: number | null }>({ covered: 0, visible: null });
    useEffect(() => {
        const viewport = window.visualViewport;
        if (!active || !viewport) return undefined;
        const read = () => {
            const covered = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
            // A pinch zoom is not a keyboard.
            setState(covered > 80 && viewport.scale < 1.05 ? { covered, visible: Math.round(viewport.height) } : { covered: 0, visible: null });
        };
        read();
        viewport.addEventListener('resize', read);
        viewport.addEventListener('scroll', read);
        return () => {
            viewport.removeEventListener('resize', read);
            viewport.removeEventListener('scroll', read);
        };
    }, [active]);
    return state;
};

const FAILURES: Readonly<Record<string, string>> = {
    OFFLINE: 'offline',
    SPELL_AI_NOT_CONFIGURED: 'notConfigured',
    AI_UNAUTHORIZED: 'unauthorized',
    AI_MODEL_NOT_FOUND: 'modelNotFound',
    AI_UNREACHABLE: 'unreachable',
    AI_CONNECTION_DROPPED: 'unreachable',
    // Gemini (and its fallback) too slow, or the drawer's own 100 s wait ran out.
    AI_TIMEOUT: 'timeout',
    CLIENT_TIMEOUT: 'timeout',
    AI_REQUEST_REFUSED: 'requestRefused',
    AI_OVERLOADED: 'overloaded',
    AI_PROVIDER_ERROR: 'overloaded',
    AI_BLOCKED: 'blocked',
    AI_TRUNCATED: 'truncated',
    AI_INVALID_RESPONSE: 'noAnswer',
    SPELL_INTERNAL: 'internal',
};

const Failure: React.FC<{ entry: Extract<ConversationEntry, { type: 'failure' }>; onRetry: () => void }> = ({ entry, onRetry }) => {
    const { t } = useTranslation('castSpell');
    const words = entry.code === 'AI_RATE_LIMITED'
        ? entry.daily ? t('failures.daily') : entry.retryAfterSeconds !== null ? t('failures.wait', { seconds: entry.retryAfterSeconds }) : t('failures.busy')
        : t(`failures.${FAILURES[entry.code] ?? 'other'}`);
    return (
        <div role="alert" className="rounded-card border border-warning/50 bg-warning/10 px-4 py-3">
            <p className="text-caption">{words}</p>
            {(entry.detail || entry.reference) && (
                <details className="spell-detail mt-1">
                    <summary className="focus-circe-gold">{t('failures.technical')}</summary>
                    {entry.detail && <p className="spell-detail-text">{entry.detail}</p>}
                    {entry.reference && <p className="text-micro text-muted-foreground">{t('failures.reference', { reference: entry.reference })}</p>}
                </details>
            )}
            <button type="button" onClick={onRetry} className="btn-nexus btn-ghost focus-circe-gold -ml-3 mt-1 h-11 px-3 text-caption text-hearth">
                <RotateCcw className="h-4 w-4" /> {t('retry')}
            </button>
        </div>
    );
};

const Conversation: React.FC<{ onKiosk: boolean; onAsk: (text: string) => void }> = ({ onKiosk, onAsk }) => {
    const { t } = useTranslation('castSpell');
    const { entries, pending, retry } = useCastSpell();
    const box = useRef<HTMLDivElement>(null);
    const last = entries[entries.length - 1];

    // A question scrolls to the end; an answer is shown from its first line,
    // however many cards come under it. Only the box moves, never the page.
    useLayoutEffect(() => {
        const scroller = box.current;
        if (!scroller) return;
        const node = last?.type === 'circe' ? scroller.querySelector<HTMLElement>(`[data-entry="${last.id}"]`) : null;
        scroller.scrollTop = node ? node.offsetTop - 16 : scroller.scrollHeight;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- editing a card must not scroll
    }, [last?.id, pending]);

    return (
        <div ref={box} role="log" aria-live="polite" aria-label={t('conversation')} className="relative min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
            {entries.length === 0 && (
                <div className="flex min-h-full flex-col items-center justify-center py-4 text-center">
                    <Emblem name="circeRod" className="icon-glow h-16 w-16" />
                    <h3 className="text-glow-hearth mt-4 font-serif text-h1">{t('welcome.title')}</h3>
                    <p className="mt-2 max-w-[19rem] text-body text-muted-foreground">{t('welcome.text')}</p>
                    <ul className="mt-6 w-full space-y-2">
                        {EXAMPLES.map((example) => (
                            <li key={example}>
                                <button type="button" onClick={() => onAsk(t(`examples.${example}`))} className="spell-example focus-circe-gold">
                                    {t(`examples.${example}`)}
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            {entries.map((entry) => {
                if (entry.type === 'person') {
                    return (
                        <div key={entry.id} data-entry={entry.id} className="flex justify-end">
                            <p className="spell-said">{entry.text}</p>
                        </div>
                    );
                }
                if (entry.type === 'failure') return <Failure key={entry.id} entry={entry} onRetry={retry} />;
                return (
                    <div key={entry.id} data-entry={entry.id} className="space-y-3">
                        {entry.text && <SpellText text={entry.text} />}
                        {entry.cards.map((card) => <CastCard key={card.proposal.id} card={card} onKiosk={onKiosk} />)}
                        {entry.sources.length > 0 && (
                            <p className="text-micro text-muted-foreground">
                                {t('sources')}{' '}
                                {entry.sources.map((source, i) => (
                                    <React.Fragment key={source.url}>
                                        {i > 0 && ' · '}
                                        <a href={source.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{source.title || new URL(source.url).hostname}</a>
                                    </React.Fragment>
                                ))}
                            </p>
                        )}
                        {entry.fallbackModel && <p className="text-micro text-muted-foreground">{t('fallback', { model: entry.fallbackModel })}</p>}
                    </div>
                );
            })}

            {pending && (
                <p className="flex items-center gap-3 text-caption text-muted-foreground">
                    <Emblem name="circeRod" className="spell-thinking h-6 w-6" />
                    {t('thinking')}
                </p>
            )}
        </div>
    );
};

/**
 * Cast a Spell: a glass slide-over on the right of a tablet or a computer, a
 * bottom sheet on a phone. One glass layer; the cards inside are inset fills.
 */
export const CastSpellDrawer: React.FC<{ onKiosk: boolean }> = ({ onKiosk }) => {
    const { t } = useTranslation('castSpell');
    const { open, setOpen, entries, pending, speakReplies, setSpeakReplies, send, clear } = useCastSpell();
    const [draft, setDraft] = useState('');
    const [unsupportedShown, setUnsupportedShown] = useState(false);
    const field = useRef<HTMLTextAreaElement>(null);
    const keyboard = useKeyboard(open);

    const ask = useCallback((text: string) => {
        if (speakReplies) unlockSpeech();
        send(text);
        setDraft('');
    }, [send, speakReplies]);

    // Spoken words are sent at once, unless something was already typed (they
    // join it) or Circe is still answering (they wait in the field).
    const voice = useSpeechInput((heard) => {
        const typed = field.current?.value.trim() ?? draft.trim();
        if (typed || pending) setDraft(typed ? `${typed} ${heard}` : heard);
        else send(heard);
    });
    const { cancel: cancelVoice, clearError } = voice;

    useEffect(() => {
        if (open) return;
        cancelVoice();
        clearError();
        setUnsupportedShown(false);
    }, [open, cancelVoice, clearError]);

    // The field grows with what is typed, up to about five lines.
    useLayoutEffect(() => {
        const area = field.current;
        if (!area) return;
        area.style.height = 'auto';
        area.style.height = `${Math.min(area.scrollHeight + 2, 136)}px`;
    }, [draft, open, voice.listening]);

    // On the Kiosk, put away after three minutes without a touch.
    const busy = pending || voice.listening;
    useEffect(() => {
        if (!open || !onKiosk || busy) return undefined;
        let timer = 0;
        const restart = () => {
            window.clearTimeout(timer);
            timer = window.setTimeout(() => setOpen(false), KIOSK_IDLE_MS);
        };
        const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
        restart();
        events.forEach((name) => window.addEventListener(name, restart, { passive: true }));
        return () => {
            window.clearTimeout(timer);
            events.forEach((name) => window.removeEventListener(name, restart));
        };
    }, [open, onKiosk, busy, setOpen]);

    const startVoice = () => {
        if (!voice.supported) {
            setUnsupportedShown(true);
            return;
        }
        // Or the microphone would hear the reply being read.
        stopSpeaking();
        if (speakReplies) unlockSpeech();
        voice.start();
    };

    const note = voice.error ? t(`voiceErrors.${voice.error}`) : unsupportedShown ? t('input.unsupported') : null;

    return (
        <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
            <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40 animate-fade-in" />
                <DialogPrimitive.Content
                    aria-describedby={undefined}
                    // No keyboard jumping up on a touch screen: the microphone may be what is wanted.
                    onOpenAutoFocus={(event) => {
                        event.preventDefault();
                        if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) field.current?.focus();
                        else (event.currentTarget as HTMLElement | null)?.focus();
                    }}
                    style={{
                        '--keyboard': `${keyboard.covered}px`,
                        ...(keyboard.visible === null ? {} : { '--sheet-room': `${keyboard.visible}px` }),
                    } as React.CSSProperties}
                    data-keyboard={keyboard.covered > 0 ? 'true' : 'false'}
                    className="spell-drawer glass-sheet"
                >
                    <header className="shrink-0 border-b border-border px-4 pb-2 pt-3 sm:px-5 sm:pt-4">
                        <div className="flex items-center gap-3">
                            <Emblem name="circeRod" className="icon-glow h-7 w-7" />
                            <DialogPrimitive.Title className="min-w-0 flex-1 font-serif text-h1 leading-tight">{t('title')}</DialogPrimitive.Title>
                            <DialogPrimitive.Close className="focus-circe-gold -mr-2 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-2 hover:text-foreground">
                                <X className="h-5 w-5" />
                                <span className="sr-only">{t('close')}</span>
                            </DialogPrimitive.Close>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                            {canSpeak() ? (
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={speakReplies}
                                    onClick={() => {
                                        setSpeakReplies(!speakReplies);
                                        // Said from the tap itself: it also lets an iPhone speak later.
                                        if (!speakReplies) speak(t('speakSample'));
                                    }}
                                    className="focus-circe-gold -ml-2 flex min-h-[2.75rem] items-center gap-2 rounded-input px-2 text-caption text-muted-foreground hover:text-foreground"
                                >
                                    {speakReplies ? <Volume2 className="icon-glow h-4 w-4 text-hearth" /> : <VolumeX className="h-4 w-4" />}
                                    <span className="text-left leading-tight">{t('speakReplies')}</span>
                                    <span aria-hidden="true" className="spell-switch" data-on={speakReplies ? 'true' : 'false'} />
                                </button>
                            ) : <span />}
                            <button
                                type="button"
                                disabled={entries.length === 0 && !pending}
                                onClick={() => {
                                    cancelVoice();
                                    clearError();
                                    clear();
                                    setDraft('');
                                }}
                                title={t('newSpellHint')}
                                className="focus-circe-gold -mr-2 flex min-h-[2.75rem] shrink-0 items-center gap-2 rounded-input px-2 text-caption font-medium text-hearth disabled:opacity-40"
                            >
                                <Eraser className="h-4 w-4" /> {t('newSpell')}
                            </button>
                        </div>
                    </header>

                    <Conversation onKiosk={onKiosk} onAsk={ask} />

                    <form
                        className="spell-composer shrink-0 border-t border-border px-3 pt-3 sm:px-4"
                        onSubmit={(event) => {
                            event.preventDefault();
                            if (draft.trim() && !pending) ask(draft);
                        }}
                    >
                        {note && <p role="status" className="mb-2 px-1 text-caption text-warning">{note}</p>}
                        <div className="flex items-end gap-2">
                            <button
                                type="button"
                                onClick={() => (voice.listening ? voice.stop() : startVoice())}
                                aria-label={voice.listening ? t('input.stop') : t('input.speak')}
                                title={voice.supported ? undefined : t('input.unsupported')}
                                aria-disabled={!voice.supported}
                                data-listening={voice.listening ? 'true' : 'false'}
                                className={cn('spell-mic focus-circe-gold', !voice.supported && 'opacity-45')}
                            >
                                {voice.supported ? <Mic className="h-6 w-6" /> : <MicOff className="h-6 w-6" />}
                            </button>
                            {voice.listening ? (
                                // The words as they are heard, in place of the field.
                                <p aria-live="polite" className="spell-heard">
                                    {voice.heard || <span className="text-muted-foreground">{t('input.listening')}</span>}
                                </p>
                            ) : (
                                <textarea
                                    ref={field}
                                    rows={1}
                                    value={draft}
                                    maxLength={MAX_MESSAGE_LENGTH}
                                    enterKeyHint="send"
                                    aria-label={t('input.label')}
                                    placeholder={t('input.placeholder')}
                                    onChange={(event) => setDraft(event.target.value)}
                                    onKeyDown={(event) => {
                                        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                                        event.preventDefault();
                                        if (draft.trim() && !pending) ask(draft);
                                    }}
                                    className="spell-well focus-circe-gold max-h-[8.5rem] min-h-[3rem] min-w-0 flex-1 resize-none py-3 leading-snug"
                                />
                            )}
                            {voice.listening ? (
                                <button type="button" onClick={cancelVoice} aria-label={t('input.cancel')} className="focus-circe-gold flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-2">
                                    <X className="h-5 w-5" />
                                </button>
                            ) : (
                                <button
                                    type="submit"
                                    disabled={!draft.trim() || pending}
                                    aria-label={t('input.send')}
                                    className="btn-circe-gold focus-circe-gold flex h-12 w-12 shrink-0 items-center justify-center !rounded-full disabled:opacity-40"
                                >
                                    <SendHorizontal className="h-5 w-5" />
                                </button>
                            )}
                        </div>
                    </form>
                </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
    );
};

export default CastSpellDrawer;
