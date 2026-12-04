import type { PinNoteRequest, PinnedNotesResponse } from '@openfamily/shared';
import { api } from './api';

export type { NoteAuthor, PinnedNote, PinnedNotesResponse } from '@openfamily/shared';

/**
 * Shared Notes (the Posts page) and the Kiosk's Pinned Notes on the client:
 * the D / M badge's ink, and the two calls. No React in here.
 */

/** "#RRGGBB" as the Family page stores member colours. */
const HEX = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

const channel = (value: string): number => {
    const c = parseInt(value, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/**
 * The initial's ink on a member's colour: midnight on a pale colour, white on
 * a deep one, whichever reads with more contrast (WCAG relative luminance).
 */
export const badgeInk = (color: string | null | undefined): 'light' | 'dark' => {
    const match = color ? HEX.exec(color.trim()) : null;
    if (!match) return 'light';
    const luminance = 0.2126 * channel(match[1]) + 0.7152 * channel(match[2]) + 0.0722 * channel(match[3]);
    // Contrast with white (1.05 / (L + 0.05)) against midnight (#0b122e, L ≈ 0.007).
    return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.057 ? 'light' : 'dark';
};

/** A first letter, upper case, when the server sent none (an older server). */
export const initialOf = (name: string | null | undefined): string => {
    const first = name ? Array.from(name.trim())[0] : undefined;
    return first ? first.toLocaleUpperCase() : '?';
};

export const fetchPinnedNotes = async (): Promise<PinnedNotesResponse> =>
    (await api.get<{ success: boolean; data: PinnedNotesResponse }>('/api/posts/pinned')).data;

/** Pins a note to the Kiosk or takes it down; the server tells every screen. */
export const pinNote = async (id: string, pinned: boolean): Promise<void> => {
    const body: PinNoteRequest = { pinned };
    await api.put(`/api/posts/${id}/pin`, body);
};
