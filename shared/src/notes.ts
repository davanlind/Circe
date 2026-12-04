// Shared Notes (the Posts page) and the Kiosk's Pinned Notes. The contract
// between the server (routes/posts.ts, lib/sharedNotes.ts) and the client
// (pages/Posts.tsx, components/notes/). Types only: imported with `import type`.

/**
 * Who wrote a note, as the household reads it: the D / M initial on a badge
 * in the member's own colour (Family page), with their photo when they have one.
 */
export interface NoteAuthor {
    id: string;
    name: string;
    /** First letter of the name, upper case: the household's D / M attribution. */
    initial: string;
    /** The linked family member's colour, `#RRGGBB`, or null when the account has no member card. */
    color: string | null;
    avatar: string | null;
}

/** A note pinned to the wall Kiosk. */
export interface PinnedNote {
    id: string;
    content: string | null;
    imageUrl: string | null;
    linkUrl: string | null;
    author: NoteAuthor;
    /** ISO times. */
    createdAt: string;
    updatedAt: string;
    pinnedAt: string;
    /** Who pinned it, when it was not the author. */
    pinnedBy: { name: string; initial: string } | null;
}

/** GET /api/posts/pinned. */
export interface PinnedNotesResponse {
    /** The ones the Kiosk shows, most recently pinned first. */
    notes: PinnedNote[];
    /** Every pinned note, also those past the Kiosk's limit. */
    total: number;
    /** How many the Kiosk shows at most. */
    limit: number;
}

/** PUT /api/posts/:id/pin. */
export interface PinNoteRequest {
    pinned: boolean;
}
