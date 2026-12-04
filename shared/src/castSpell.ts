// Cast a Spell: Circe's voice and text household command centre. The contract
// between the server (services/castSpell, routes/castSpell) and the client
// (components/castSpell). Types only: imported with `import type`.
//
// Reading happens on the server while Circe answers. Writing never does: a
// chat turn only returns proposals, shown as Cast cards, and POST
// /api/circe/spells/execute saves what the person confirmed on one of them.

import type { SmartHomeClimate, SmartHomeCommandError, SmartHomeDomain } from './smartHome';
import type { BeachPopularityTier, CompassPoint } from './spells';

/** What Circe can look up by itself, without asking. */
export type CastReadTool =
    | 'get_pantry_items'
    | 'get_shopping_list'
    | 'get_recipes'
    | 'get_calendar_events'
    | 'get_tasks'
    | 'get_spells_and_beach_day'
    | 'suggest_beaches'
    | 'get_smart_home_devices'
    | 'get_morning_briefing'
    | 'get_notes';

/** What Circe can only propose. */
export type CastWriteTool =
    | 'propose_add_shopping_items'
    | 'propose_update_pantry'
    | 'propose_create_calendar_event'
    | 'propose_create_task'
    | 'propose_complete_task'
    | 'propose_save_favourite_beach'
    | 'propose_remove_favourite_beach'
    | 'propose_smart_home_action'
    | 'propose_create_note';

export type CastActionKind =
    | 'add_shopping_items'
    | 'update_pantry'
    | 'create_calendar_event'
    | 'create_task'
    | 'complete_task'
    | 'save_favourite_beach'
    | 'remove_favourite_beach'
    | 'smart_home_action'
    | 'create_note';

export type CastPantryLocation = 'fridge' | 'freezer' | 'cupboard' | 'other';
/** Stored as the Tasks page stores them. */
export type CastTaskPriority = 'Haute' | 'Moyenne' | 'Basse';

// ─── What is saved (the execute payload) ─────────────────────────────────────

export interface CastShoppingItem {
    /** Names the row inside its card. */
    ref: string;
    name: string;
    quantity: number | null;
    unit: string | null;
    /** One of the family's shopping categories. */
    category: string;
    notes: string | null;
}

export interface CastPantryItem {
    ref: string;
    /** A new pantry item, or a new quantity for an existing one. */
    change: 'add' | 'update';
    /** The existing item (`update`), null for a new one. */
    pantryItemId: string | null;
    name: string;
    /** What the pantry will hold: the amount added (`add`) or the new total (`update`). */
    quantity: number | null;
    unit: string | null;
    location: CastPantryLocation;
    /** YYYY-MM-DD. */
    expiresOn: string | null;
    /** What the pantry held when the card was made: a later change stops the cast. */
    previousQuantity: number | null;
}

export interface CastCalendarEvent {
    title: string;
    /** Wall-clock time at home, YYYY-MM-DDTHH:mm. */
    start: string;
    end: string | null;
    allDay: boolean;
    location: string | null;
    notes: string | null;
}

export interface CastTask {
    title: string;
    /** YYYY-MM-DD. */
    dueDate: string | null;
    priority: CastTaskPriority | null;
    notes: string | null;
}

export interface CastTaskCompletion {
    taskId: string;
    title: string;
}

export interface CastBeach {
    name: string;
    region: string | null;
    /** Both or neither: without them the beach has no live conditions of its own. */
    latitude: number | null;
    longitude: number | null;
    facingDirection: CompassPoint;
    popularityTier: BeachPopularityTier;
    vibeNotes: string | null;
}

export interface CastBeachRemoval {
    beachId: string;
    name: string;
}

/** A Shared Note (the Posts page), signed by whoever taps Cast. */
export interface CastNote {
    content: string;
    /** Also on the wall Kiosk's Pinned Notes, until someone takes it down. */
    pinToKiosk: boolean;
}

/** The Home Assistant services Circe may cast, and no others. */
export type CastSmartHomeService =
    | 'light/turn_on'
    | 'light/turn_off'
    | 'switch/toggle'
    | 'scene/turn_on'
    | 'script/turn_on'
    | 'climate/set_temperature'
    | 'lock/lock'
    | 'lock/unlock';

export interface CastSmartHomeItem {
    ref: string;
    /** One the parents chose in Settings > Smart Home: checked again when it is cast. */
    entityId: string;
    service: CastSmartHomeService;
    /** light/turn_on only, 1 to 100. */
    brightnessPct: number | null;
    /** climate/set_temperature only, in the unit the device works in. */
    temperature: number | null;
    /** switch/toggle only: what it was when the card was made. A switch flipped since would go the wrong way. */
    expectedState: string | null;
    /** Locks only: the person said yes to the security warning. Never set by Gemini. */
    confirmed?: boolean;
}

export type CastAction =
    | { kind: 'add_shopping_items'; items: CastShoppingItem[] }
    | { kind: 'update_pantry'; items: CastPantryItem[] }
    | { kind: 'create_calendar_event'; event: CastCalendarEvent }
    | { kind: 'create_task'; task: CastTask }
    | { kind: 'complete_task'; completion: CastTaskCompletion }
    | { kind: 'save_favourite_beach'; beach: CastBeach }
    | { kind: 'remove_favourite_beach'; removal: CastBeachRemoval }
    /** A lock is always the only item of its card. */
    | { kind: 'smart_home_action'; items: CastSmartHomeItem[] }
    | { kind: 'create_note'; note: CastNote };

// ─── What is proposed (a Cast card) ──────────────────────────────────────────

export interface CastShoppingItemProposal extends CastShoppingItem {
    /** Already waiting on the list: starts unticked. */
    alreadyOnList: boolean;
}

/** Why a pantry row changes, for its label on the card. */
export type CastPantryReason = 'new' | 'restocked' | 'used' | 'used_up' | 'low';

export interface CastPantryItemProposal extends CastPantryItem {
    reason: CastPantryReason;
}

export interface CastCompletionProposal extends CastTaskCompletion {
    dueDate: string | null;
}

export interface CastBeachProposal extends Omit<CastBeach, 'facingDirection'> {
    /** Null when nobody could say: the person picks it before casting. */
    facingDirection: CompassPoint | null;
    /** Where the location comes from, and how sure it is. */
    location: 'exact' | 'approximate' | 'missing';
}

export interface CastBeachRemovalProposal extends CastBeachRemoval {
    region: string | null;
}

/** A device action as shown on its card: the item, with what the person needs to see before saying yes. */
export interface CastSmartHomeItemProposal extends Omit<CastSmartHomeItem, 'confirmed'> {
    domain: SmartHomeDomain;
    name: string;
    room: string | null;
    /** Home Assistant's word for it when the card was made. */
    state: string;
    dimmable: boolean;
    /** Climate only. */
    climate: Pick<SmartHomeClimate, 'unit' | 'target' | 'min' | 'max'> | null;
}

export type CastProposal =
    | { id: string; kind: 'add_shopping_items'; items: CastShoppingItemProposal[] }
    | { id: string; kind: 'update_pantry'; items: CastPantryItemProposal[] }
    | { id: string; kind: 'create_calendar_event'; event: CastCalendarEvent }
    | { id: string; kind: 'create_task'; task: CastTask }
    | { id: string; kind: 'complete_task'; completion: CastCompletionProposal }
    | { id: string; kind: 'save_favourite_beach'; beach: CastBeachProposal }
    | { id: string; kind: 'remove_favourite_beach'; removal: CastBeachRemovalProposal }
    | { id: string; kind: 'smart_home_action'; items: CastSmartHomeItemProposal[] }
    | { id: string; kind: 'create_note'; note: CastNote };

// ─── POST /api/circe/spells/chat ─────────────────────────────────────────────

export interface CastChatMessage {
    role: 'user' | 'circe';
    text: string;
}

/** What became of the cards shown earlier in the conversation, so Circe does not offer them again. */
export interface CastCardNote {
    kind: CastActionKind;
    status: 'waiting' | 'cast' | 'dismissed';
    summary: string;
}

export interface CastChatRequest {
    /** The conversation so far, oldest first; the last message is the person's. */
    messages: CastChatMessage[];
    cards?: CastCardNote[];
    /** The app's language (two letters), used when the person's own is unclear. */
    language?: string;
}

/** A page Google Search found (only with GEMINI_ENABLE_SEARCH_GROUNDING=true). */
export interface CastSource {
    title: string;
    url: string;
}

export interface CastChatResponse {
    /** Circe's words; may be empty when a card says it all. */
    reply: string;
    proposals: CastProposal[];
    /** What was looked up for this answer. */
    toolsUsed: CastReadTool[];
    model: string;
    /** The main model was rate limited (429), unavailable (503/504) or too slow, and GEMINI_SPELL_FALLBACK_MODEL answered. */
    fallbackUsed: boolean;
    sources: CastSource[];
}

/** Why a question could not be answered. The drawer has words for each. */
export type CastFailureCode =
    | 'SPELL_AI_NOT_CONFIGURED'
    | 'AI_RATE_LIMITED'
    | 'AI_UNAUTHORIZED'
    | 'AI_MODEL_NOT_FOUND'
    | 'AI_UNREACHABLE'
    | 'AI_CONNECTION_DROPPED'
    /** Gemini did not answer in time: one request (and the fallback after it), or the whole turn. */
    | 'AI_TIMEOUT'
    /** Google answered 400: the request itself, so asking again will not help. */
    | 'AI_REQUEST_REFUSED'
    /** Google answered 5xx. */
    | 'AI_OVERLOADED'
    | 'AI_BLOCKED'
    | 'AI_TRUNCATED'
    | 'AI_INVALID_RESPONSE'
    | 'AI_PROVIDER_ERROR'
    | 'SPELL_INTERNAL';

/** What /chat answers when it fails. */
export interface CastChatFailure {
    success: false;
    error: CastFailureCode;
    /** One technical line, safe to show: no key, no address, no household data. */
    detail: string | null;
    /** The same short code is in the server's log. */
    reference: string;
    /** Rate limits only. */
    daily?: boolean;
    retryAfterSeconds?: number | null;
}

// ─── POST /api/circe/spells/execute ──────────────────────────────────────────

export interface CastExecuteRequest {
    /** The card's id: the same card is only ever saved once. */
    proposalId: string;
    action: CastAction;
}

/** A device that did not do it, on a card where others did. */
export interface CastDeviceFailure {
    ref: string;
    reason: SmartHomeCommandError;
}

export interface CastExecuteResult {
    kind: CastActionKind;
    /** Rows added or changed. */
    saved: number;
    ids: string[];
    /** A child ticked a chore worth points: a parent still has to approve it. */
    pendingApproval: boolean;
    /** Smart home cards only. When none of the devices answered, the request fails instead. */
    failed?: CastDeviceFailure[];
}

export interface CastConflict {
    /** The card's row (`ref`), or null for the whole card. */
    ref: string | null;
    reason: 'pantry_item_missing' | 'pantry_item_changed' | 'task_missing' | 'task_already_done'
        /** No longer one of the devices the parents chose. */
        | 'device_not_selected'
        /** A switch flipped since the card was made. */
        | 'device_changed'
        | 'beach_missing'
        | 'beach_already_saved'
        | 'too_many_beaches';
}
