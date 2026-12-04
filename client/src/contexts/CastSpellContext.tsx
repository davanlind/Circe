import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, ApiTimeoutError } from '../lib/api';
import i18n from '../i18n';
import { speak, stopSpeaking } from '../hooks/useSpeech';
import {
    loadConversation,
    MAX_MESSAGE_LENGTH,
    newCard,
    newId,
    saveConversation,
    toAction,
    toChatRequest,
    type CastCardState,
    type CastChatFailure,
    type CastChatResponse,
    type CastConflict,
    type CastExecuteResult,
    type ConversationEntry,
} from '../lib/castSpell';

/**
 * Cast a Spell, above every page: whether the drawer is open, and the
 * conversation of this session, so that both survive moving from one page to
 * another and to the Kiosk.
 */

interface CastSpellContextType {
    open: boolean;
    setOpen: (open: boolean) => void;
    entries: ConversationEntry[];
    /** Circe is answering. */
    pending: boolean;
    speakReplies: boolean;
    setSpeakReplies: (on: boolean) => void;
    send: (text: string) => void;
    /** Asks the last question again after a failure. */
    retry: () => void;
    /** New Spell: forgets the conversation. */
    clear: () => void;
    updateCard: (cardId: string, change: Partial<CastCardState>) => void;
    cast: (cardId: string) => void;
}

const CastSpellContext = createContext<CastSpellContextType | undefined>(undefined);

const SPEAK_KEY = 'circe_cast_spell_speak';

/** Off until switched on, and off again in the next session. */
const loadSpeakReplies = (): boolean => {
    try {
        return sessionStorage.getItem(SPEAK_KEY) === 'on';
    } catch {
        return false;
    }
};

/**
 * How long the drawer waits for an answer: above the server's own 90 s for a
 * whole turn (fallback included) and its 95 s backstop, below nginx's 300 s.
 */
const CHAT_TIMEOUT_MS = 100_000;

const failureOf = (error: unknown): ConversationEntry => {
    const body = error instanceof ApiError ? error.body as Partial<CastChatFailure> | null : null;
    return {
        id: newId(),
        type: 'failure',
        // Our own wait ran out; anything else but an answer from the server is the connection.
        code: error instanceof ApiError ? error.message : error instanceof ApiTimeoutError ? 'CLIENT_TIMEOUT' : 'OFFLINE',
        daily: body?.daily === true,
        retryAfterSeconds: typeof body?.retryAfterSeconds === 'number' ? body.retryAfterSeconds : null,
        detail: typeof body?.detail === 'string' ? body.detail : null,
        reference: typeof body?.reference === 'string' ? body.reference : null,
    };
};

const changeCard = (entries: ConversationEntry[], cardId: string, change: Partial<CastCardState>): ConversationEntry[] =>
    entries.map((entry) => (entry.type === 'circe' && entry.cards.some((card) => card.proposal.id === cardId)
        ? { ...entry, cards: entry.cards.map((card) => (card.proposal.id === cardId ? { ...card, ...change } : card)) }
        : entry));

export const CastSpellProvider: React.FC<{ userId: string; children: React.ReactNode }> = ({ userId, children }) => {
    const [open, setOpenState] = useState(false);
    const [entries, setEntries] = useState<ConversationEntry[]>(() => loadConversation(userId));
    const [pending, setPending] = useState(false);
    const [speakReplies, setSpeakRepliesState] = useState(loadSpeakReplies);

    // What the callbacks read: the latest, without remaking them at each change.
    const latest = useRef({ entries, pending, speakReplies, open });
    latest.current = { entries, pending, speakReplies, open };
    /** Goes up at each New Spell: an answer to the previous conversation is dropped. */
    const conversation = useRef(0);

    useEffect(() => saveConversation(userId, entries), [userId, entries]);

    const setOpen = useCallback((next: boolean) => {
        if (!next) stopSpeaking();
        setOpenState(next);
    }, []);

    const setSpeakReplies = useCallback((on: boolean) => {
        if (!on) stopSpeaking();
        setSpeakRepliesState(on);
        try {
            sessionStorage.setItem(SPEAK_KEY, on ? 'on' : 'off');
        } catch {
            // Kept in memory only.
        }
    }, []);

    const ask = useCallback(async (next: ConversationEntry[]) => {
        const asked = conversation.current;
        // At once, so that a second tap in the same moment finds it pending.
        latest.current = { ...latest.current, entries: next, pending: true };
        setEntries(next);
        setPending(true);
        stopSpeaking();
        let answer: ConversationEntry;
        try {
            const { data } = await api.post<{ success: boolean; data: CastChatResponse }>('/api/circe/spells/chat', {
                ...toChatRequest(next),
                language: (i18n.resolvedLanguage || i18n.language || 'en').split('-')[0],
            }, { timeoutMs: CHAT_TIMEOUT_MS });
            answer = {
                id: newId(),
                type: 'circe',
                text: data.reply,
                cards: data.proposals.map(newCard),
                sources: data.sources,
                fallbackModel: data.fallbackUsed ? data.model : null,
            };
        } catch (error) {
            answer = failureOf(error);
        }
        if (asked !== conversation.current) return;
        setPending(false);
        setEntries((current) => [...current, answer]);
        if (answer.type === 'circe' && answer.text && latest.current.speakReplies && latest.current.open) speak(answer.text);
    }, []);

    const send = useCallback((text: string) => {
        const said = text.trim().slice(0, MAX_MESSAGE_LENGTH);
        if (!said || latest.current.pending) return;
        const before = latest.current.entries.filter((entry) => entry.type !== 'failure');
        void ask([...before, { id: newId(), type: 'person', text: said }]);
    }, [ask]);

    const retry = useCallback(() => {
        if (latest.current.pending) return;
        const before = latest.current.entries.filter((entry) => entry.type !== 'failure');
        if (before[before.length - 1]?.type === 'person') void ask(before);
    }, [ask]);

    const clear = useCallback(() => {
        conversation.current += 1;
        stopSpeaking();
        setPending(false);
        setEntries([]);
    }, []);

    const updateCard = useCallback((cardId: string, change: Partial<CastCardState>) => {
        setEntries((current) => changeCard(current, cardId, change));
    }, []);

    const cast = useCallback((cardId: string) => {
        const card = latest.current.entries
            .flatMap((entry) => (entry.type === 'circe' ? entry.cards : []))
            .find((candidate) => candidate.proposal.id === cardId);
        const action = card?.status === 'waiting' ? toAction(card) : null;
        if (!action) return;

        const change = (next: Partial<CastCardState>) => {
            latest.current = { ...latest.current, entries: changeCard(latest.current.entries, cardId, next) };
            setEntries((current) => changeCard(current, cardId, next));
        };
        change({ status: 'casting', error: undefined, conflicts: undefined });
        api.post<{ success: boolean; data: CastExecuteResult }>('/api/circe/spells/execute', { proposalId: cardId, action })
            .then(({ data }) => change({ status: 'cast', pendingApproval: data.pendingApproval, failed: data.failed }))
            .catch((error: unknown) => {
                const body = error instanceof ApiError ? error.body as { conflicts?: CastConflict[] } | null : null;
                change({
                    status: 'waiting',
                    error: error instanceof ApiError ? error.message : 'OFFLINE',
                    conflicts: Array.isArray(body?.conflicts) ? body.conflicts : undefined,
                });
            });
    }, []);

    const value = useMemo(
        () => ({ open, setOpen, entries, pending, speakReplies, setSpeakReplies, send, retry, clear, updateCard, cast }),
        [open, setOpen, entries, pending, speakReplies, setSpeakReplies, send, retry, clear, updateCard, cast],
    );

    return <CastSpellContext.Provider value={value}>{children}</CastSpellContext.Provider>;
};

export const useCastSpell = (): CastSpellContextType => {
    const context = useContext(CastSpellContext);
    if (!context) throw new Error('useCastSpell must be used within CastSpellProvider');
    return context;
};
