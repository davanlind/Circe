import type {
    CastAction,
    CastActionKind,
    CastCardNote,
    CastChatMessage,
    CastConflict,
    CastDeviceFailure,
    CastProposal,
    CastSmartHomeItemProposal,
    CastSource,
} from '@openfamily/shared';
import { isWholeLocation } from './spells';

export type {
    CastAction,
    CastActionKind,
    CastBeachProposal,
    CastChatFailure,
    CastChatRequest,
    CastChatResponse,
    CastConflict,
    CastDeviceFailure,
    CastExecuteRequest,
    CastExecuteResult,
    CastPantryItemProposal,
    CastPantryLocation,
    CastProposal,
    CastShoppingItemProposal,
    CastSmartHomeItemProposal,
    CastSource,
    CastTaskPriority,
} from '@openfamily/shared';

/**
 * Cast a Spell on the client: the conversation as it is kept for the session,
 * what of it goes back to the server, and the payload of a card once the
 * person has unticked or edited its lines. No React in here.
 */

export const MAX_MESSAGE_LENGTH = 2000;
/** As the server takes it (MAX_NOTE_LENGTH): short enough to read on the Kiosk. */
export const MAX_NOTE_LENGTH = 1000;
const MAX_MESSAGES = 60;
const MAX_CARDS = 30;

/** Where a card stands. `casting` is only while the request is under way. */
export type CardStatus = 'waiting' | 'casting' | 'cast' | 'dismissed';

export interface CastCardState {
    /** As proposed, then as edited on the card. */
    proposal: CastProposal;
    /** Refs of the unticked lines. */
    off: string[];
    status: CardStatus;
    /** A child ticked a chore worth points. */
    pendingApproval?: boolean;
    /** Devices that did not do it, on a card where others did. */
    failed?: CastDeviceFailure[];
    conflicts?: CastConflict[];
    /** An error code, shown under the card. */
    error?: string;
}

export type ConversationEntry =
    | { id: string; type: 'person'; text: string }
    | { id: string; type: 'circe'; text: string; cards: CastCardState[]; sources: CastSource[]; fallbackModel: string | null }
    /** The last question could not be answered. Never sent to Gemini. */
    | {
        id: string;
        type: 'failure';
        code: string;
        daily: boolean;
        retryAfterSeconds: number | null;
        /** One safe technical line from the server, and where to find it in its log. */
        detail?: string | null;
        reference?: string | null;
    };

export const newId = (): string =>
    (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export const newCard = (proposal: CastProposal): CastCardState => ({
    proposal,
    // What is already on the shopping list starts unticked.
    off: proposal.kind === 'add_shopping_items' ? proposal.items.filter((item) => item.alreadyOnList).map((item) => item.ref) : [],
    status: 'waiting',
});

// ── Devices ──────────────────────────────────────────────────────────────────

export const isLockItem = (item: Pick<CastSmartHomeItemProposal, 'service'>): boolean =>
    item.service === 'lock/lock' || item.service === 'lock/unlock';

/** What the card will do to a device: a toggle is said as what it leads to. */
export const deviceVerb = ({ service, expectedState }: CastSmartHomeItemProposal): 'turnOn' | 'turnOff' | 'run' | 'setTo' | 'lock' | 'unlock' => {
    switch (service) {
        case 'light/turn_on': return 'turnOn';
        case 'light/turn_off': return 'turnOff';
        case 'switch/toggle': return expectedState === 'on' ? 'turnOff' : 'turnOn';
        case 'scene/turn_on':
        case 'script/turn_on': return 'run';
        case 'climate/set_temperature': return 'setTo';
        case 'lock/lock': return 'lock';
        case 'lock/unlock': return 'unlock';
    }
};

/** A brightness or a temperature typed on the card that the device would refuse. */
const isDeviceItemComplete = (item: CastSmartHomeItemProposal): boolean => {
    if (item.service === 'light/turn_on' && item.brightnessPct !== null) {
        return Number.isInteger(item.brightnessPct) && item.brightnessPct >= 1 && item.brightnessPct <= 100;
    }
    if (item.service === 'climate/set_temperature') {
        return item.temperature !== null && (!item.climate || (item.temperature >= item.climate.min && item.temperature <= item.climate.max));
    }
    return true;
};

// ── What the server is told ──────────────────────────────────────────────────

const amount = (quantity: number | null, unit: string | null): string =>
    [quantity === null ? '' : String(quantity), unit ?? ''].filter(Boolean).join(' ');

/** A card in one line of plain text, for Gemini's memory of the conversation. */
export const summaryOf = ({ proposal, off, status, failed }: CastCardState): string => {
    const lines = (items: Array<{ ref: string; name: string; quantity: number | null; unit: string | null }>) => {
        const said = (item: { name: string; quantity: number | null; unit: string | null }) => [item.name, amount(item.quantity, item.unit)].filter(Boolean).join(' ');
        const kept = items.filter((item) => !off.includes(item.ref)).map(said).join(', ');
        const left = items.filter((item) => off.includes(item.ref)).map((item) => item.name).join(', ');
        return left && status === 'cast' ? `${kept} (left out: ${left})` : kept || left;
    };
    const text = (() => {
        switch (proposal.kind) {
            case 'add_shopping_items': return lines(proposal.items);
            case 'update_pantry': return lines(proposal.items);
            case 'create_calendar_event': return `${proposal.event.title}, ${proposal.event.start}${proposal.event.end ? ` to ${proposal.event.end}` : ''}`;
            case 'create_task': return `${proposal.task.title}${proposal.task.dueDate ? `, due ${proposal.task.dueDate}` : ''}`;
            case 'complete_task': return proposal.completion.title;
            case 'save_favourite_beach': return [proposal.beach.name, proposal.beach.region].filter(Boolean).join(', ');
            case 'remove_favourite_beach': return proposal.removal.name;
            case 'smart_home_action': return proposal.items
                .filter((item) => !off.includes(item.ref))
                .map((item) => [
                    item.service,
                    item.entityId,
                    item.brightnessPct === null ? '' : `${item.brightnessPct}%`,
                    item.temperature === null ? '' : `${item.temperature}°`,
                    failed?.some(({ ref }) => ref === item.ref) ? '(did not respond)' : '',
                ].filter(Boolean).join(' '))
                .join(', ');
            case 'create_note': return `${proposal.note.content}${proposal.note.pinToKiosk ? ' (pinned to the Kiosk)' : ''}`;
        }
    })();
    return text.slice(0, 480);
};

export const toChatRequest = (entries: readonly ConversationEntry[]): { messages: CastChatMessage[]; cards: CastCardNote[] } => ({
    messages: entries
        .flatMap((entry): CastChatMessage[] => (entry.type === 'failure' || !entry.text.trim()
            ? []
            : [{ role: entry.type === 'person' ? 'user' : 'circe', text: entry.text.slice(0, 8000) }]))
        .slice(-MAX_MESSAGES),
    cards: entries
        .flatMap((entry) => (entry.type === 'circe' ? entry.cards : []))
        .slice(-MAX_CARDS)
        .map((card) => ({
            kind: card.proposal.kind,
            status: card.status === 'casting' ? 'waiting' : card.status,
            summary: summaryOf(card),
        })),
});

// ── What a card saves ────────────────────────────────────────────────────────

const nullIfBlank = (value: string | null): string | null => (value?.trim() ? value.trim() : null);

/** The ticked lines of a card, ready for /execute. Null when there is nothing to cast, or a line is not complete. */
export const toAction = ({ proposal, off }: CastCardState): CastAction | null => {
    switch (proposal.kind) {
        case 'add_shopping_items': {
            const items = proposal.items.filter((item) => !off.includes(item.ref));
            if (items.length === 0 || items.some((item) => !item.name.trim())) return null;
            return {
                kind: proposal.kind,
                items: items.map(({ ref, name, quantity, unit, category, notes }) =>
                    ({ ref, name: name.trim(), quantity, unit: nullIfBlank(unit), category, notes: nullIfBlank(notes) })),
            };
        }
        case 'update_pantry': {
            const items = proposal.items.filter((item) => !off.includes(item.ref));
            if (items.length === 0 || items.some((item) => !item.name.trim() || (item.change === 'update' && item.quantity === null))) return null;
            return {
                kind: proposal.kind,
                items: items.map(({ ref, change, pantryItemId, name, quantity, unit, location, expiresOn, previousQuantity }) =>
                    ({ ref, change, pantryItemId, name: name.trim(), quantity, unit: nullIfBlank(unit), location, expiresOn: nullIfBlank(expiresOn), previousQuantity })),
            };
        }
        case 'create_calendar_event': {
            const { event } = proposal;
            if (!event.title.trim() || !event.start || (event.end !== null && event.end <= event.start)) return null;
            return {
                kind: proposal.kind,
                event: { ...event, title: event.title.trim(), location: nullIfBlank(event.location), notes: nullIfBlank(event.notes) },
            };
        }
        case 'create_task': {
            const { task } = proposal;
            if (!task.title.trim()) return null;
            return { kind: proposal.kind, task: { ...task, title: task.title.trim(), dueDate: nullIfBlank(task.dueDate), notes: nullIfBlank(task.notes) } };
        }
        case 'complete_task':
            return { kind: proposal.kind, completion: { taskId: proposal.completion.taskId, title: proposal.completion.title } };
        case 'save_favourite_beach': {
            const { name, region, latitude, longitude, facingDirection, popularityTier, vibeNotes } = proposal.beach;
            if (!name.trim() || facingDirection === null || !isWholeLocation(latitude, longitude)) return null;
            return {
                kind: proposal.kind,
                beach: { name: name.trim(), region: nullIfBlank(region), latitude, longitude, facingDirection, popularityTier, vibeNotes: nullIfBlank(vibeNotes) },
            };
        }
        case 'remove_favourite_beach':
            return { kind: proposal.kind, removal: { beachId: proposal.removal.beachId, name: proposal.removal.name } };
        case 'smart_home_action': {
            const items = proposal.items.filter((item) => !off.includes(item.ref));
            if (items.length === 0 || !items.every(isDeviceItemComplete)) return null;
            return {
                kind: proposal.kind,
                items: items.map((item) => ({
                    ref: item.ref,
                    entityId: item.entityId,
                    service: item.service,
                    brightnessPct: item.brightnessPct,
                    temperature: item.temperature,
                    expectedState: item.expectedState,
                    // This payload only leaves with a tap on the lock's own button,
                    // under its security warning. The proposal never carries it.
                    ...(isLockItem(item) ? { confirmed: true } : {}),
                })),
            };
        }
        case 'create_note': {
            const content = proposal.note.content.trim();
            if (!content || content.length > MAX_NOTE_LENGTH) return null;
            return { kind: proposal.kind, note: { content, pinToKiosk: proposal.note.pinToKiosk } };
        }
    }
};

/** The page that shows what a card saved. */
export const PAGE_OF: Readonly<Record<CastActionKind, string>> = {
    add_shopping_items: '/shopping',
    update_pantry: '/pantry',
    create_calendar_event: '/calendar',
    create_task: '/tasks',
    complete_task: '/tasks',
    save_favourite_beach: '/spells',
    remove_favourite_beach: '/spells',
    smart_home_action: '/smart-home',
    create_note: '/posts',
};

// ── The session ──────────────────────────────────────────────────────────────

const STORAGE_KEY = 'circe_cast_spell';

/**
 * The conversation lasts as long as the browser tab (sessionStorage), and
 * belongs to one person: somebody else signing in on the same tab starts anew.
 */
export const loadConversation = (userId: string): ConversationEntry[] => {
    try {
        const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null') as { userId?: string; entries?: ConversationEntry[] } | null;
        if (!saved || saved.userId !== userId || !Array.isArray(saved.entries)) return [];
        // A cast cut short by a reload can be tried again: the server saves a card once.
        return saved.entries.map((entry) => (entry.type === 'circe'
            ? { ...entry, cards: entry.cards.map((card) => (card.status === 'casting' ? { ...card, status: 'waiting' as const } : card)) }
            : entry));
    } catch {
        return [];
    }
};

export const saveConversation = (userId: string, entries: readonly ConversationEntry[]): void => {
    try {
        if (entries.length === 0) sessionStorage.removeItem(STORAGE_KEY);
        else sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, entries }));
    } catch {
        // Storage full or blocked: the conversation lives in memory only.
    }
};

// ── Words ────────────────────────────────────────────────────────────────────

/** A reply without its light markup, for reading aloud. */
export const plainText = (text: string): string => text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(^|\s)[*_](\S[^*_]*)[*_](?=\s|[.,!?]|$)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*(?:[-*•]|#{1,6})\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();

/** One sentence at a time for speechSynthesis: Chrome goes silent in the middle of a long text. */
export const speechPieces = (text: string): string[] =>
    plainText(text)
        .split(/\n+/)
        // A full stop only ends a sentence before a space, so "1.5 L" stays whole.
        .flatMap((line) => line.match(/.+?(?:[.!?。！？]+(?=\s|$)|$)/g) ?? [])
        .map((piece) => piece.trim())
        .filter(Boolean);
