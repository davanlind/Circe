// Cast a Spell: Circe's voice and text household command centre. The contract
// between the server (services/castSpell, routes/castSpell) and the client
// (components/castSpell). Types only: imported with `import type`.
//
// Reading happens on the server while Circe answers. Writing never does: a
// chat turn only returns proposals, shown as Cast cards, and POST
// /api/circe/spells/execute saves what the person confirmed on one of them.

/** What Circe can look up by itself, without asking. */
export type CastReadTool =
    | 'get_pantry_items'
    | 'get_shopping_list'
    | 'get_recipes'
    | 'get_calendar_events'
    | 'get_tasks'
    | 'get_spells_and_beach_day';

/** What Circe can only propose. */
export type CastWriteTool =
    | 'propose_add_shopping_items'
    | 'propose_update_pantry'
    | 'propose_create_calendar_event'
    | 'propose_create_task'
    | 'propose_complete_task';

export type CastActionKind =
    | 'add_shopping_items'
    | 'update_pantry'
    | 'create_calendar_event'
    | 'create_task'
    | 'complete_task';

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

export type CastAction =
    | { kind: 'add_shopping_items'; items: CastShoppingItem[] }
    | { kind: 'update_pantry'; items: CastPantryItem[] }
    | { kind: 'create_calendar_event'; event: CastCalendarEvent }
    | { kind: 'create_task'; task: CastTask }
    | { kind: 'complete_task'; completion: CastTaskCompletion };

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

export type CastProposal =
    | { id: string; kind: 'add_shopping_items'; items: CastShoppingItemProposal[] }
    | { id: string; kind: 'update_pantry'; items: CastPantryItemProposal[] }
    | { id: string; kind: 'create_calendar_event'; event: CastCalendarEvent }
    | { id: string; kind: 'create_task'; task: CastTask }
    | { id: string; kind: 'complete_task'; completion: CastCompletionProposal };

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
    /** The main model was rate limited (429) and GEMINI_SPELL_FALLBACK_MODEL answered. */
    fallbackUsed: boolean;
    sources: CastSource[];
}

// ─── POST /api/circe/spells/execute ──────────────────────────────────────────

export interface CastExecuteRequest {
    /** The card's id: the same card is only ever saved once. */
    proposalId: string;
    action: CastAction;
}

export interface CastExecuteResult {
    kind: CastActionKind;
    /** Rows added or changed. */
    saved: number;
    ids: string[];
    /** A child ticked a chore worth points: a parent still has to approve it. */
    pendingApproval: boolean;
}

export interface CastConflict {
    /** The card's row (`ref`), or null for the whole card. */
    ref: string | null;
    reason: 'pantry_item_missing' | 'pantry_item_changed' | 'task_missing' | 'task_already_done';
}
