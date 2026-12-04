// Cast a Spell and the Shared Notes (the Posts page, lib/sharedNotes):
//
//   get_notes            read, runs at once: the family's notes, newest first,
//                        who wrote them, whether they are on the Kiosk, who saw them.
//   propose_create_note  write, a card only: "Leave a note for Sam that the
//                        parcel is on the bench". Signed by whoever taps Cast
//                        (execute.ts), pinned to the Kiosk if the card says so.
//
// Photos are never sent to Gemini: a note with one only says so.

import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { initialOf } from '../../lib/sharedNotes';
import { compact } from './compact';
import type { ProposalOutcome } from './proposals';
import type { CastContext } from './readTools';
import type { CreateNoteArgs, NotesArgs } from './schemas';

const NOTES_LISTED = 30;
const WORDS_SENT = 500;

interface NoteRow {
    id: string;
    content: string | null;
    has_photo: boolean;
    link_url: string | null;
    minutes_ago: string | number | null;
    pinned_to_kiosk: boolean;
    author_name: string | null;
}

/** "3 hours ago", in words Gemini passes on as they are. */
export const agoText = (minutes: number | null): string | null => {
    if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return null;
    if (minutes < 2) return 'just now';
    if (minutes < 60) return `${Math.floor(minutes)} minutes ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours === 1 ? 'an hour ago' : `${hours} hours ago`;
    const days = Math.floor(hours / 24);
    return days === 1 ? 'yesterday' : `${days} days ago`;
};

export const readNotes = async (context: CastContext, args: z.infer<typeof NotesArgs>): Promise<Record<string, unknown>> => {
    // The age is worked out by PostgreSQL in the zone the note was written in
    // (created_at has none), so it is right whatever zone the server runs in.
    const result = await context.read(
        `SELECT p.id, p.content, (p.image_url IS NOT NULL) AS has_photo, p.link_url, p.pinned_to_kiosk,
                FLOOR(EXTRACT(EPOCH FROM (LOCALTIMESTAMP - p.created_at)) / 60) AS minutes_ago,
                u.name AS author_name
         FROM family_posts p
         JOIN users u ON u.id = p.author_user_id
         WHERE p.user_id = $1 ${args.pinned_only ? 'AND p.pinned_to_kiosk' : ''}
         ORDER BY p.created_at DESC
         LIMIT 200`,
        [context.familyId],
    );
    const wanted = args.query?.toLowerCase();
    const rows = (result.rows as NoteRow[])
        .filter((row) => !wanted || (row.content ?? '').toLowerCase().includes(wanted))
        .slice(0, NOTES_LISTED);

    const seen = new Map<string, string[]>();
    if (rows.length > 0) {
        const readers = await context.read(
            `SELECT s.post_id, u.name FROM family_post_seen s
             JOIN family_posts p ON p.id = s.post_id
             JOIN users u ON u.id = s.user_id
             WHERE p.user_id = $1 AND s.post_id = ANY($2::uuid[])
             ORDER BY s.seen_at ASC`,
            [context.familyId, rows.map((row) => row.id)],
        );
        for (const reader of readers.rows as Array<{ post_id: string; name: string }>) {
            seen.set(reader.post_id, [...(seen.get(reader.post_id) ?? []), reader.name]);
        }
    }

    if (rows.length === 0) {
        return {
            notes: [],
            notes_note: args.query || args.pinned_only
                ? 'No shared note matches.'
                : 'The family has no shared notes yet. They live on the Posts page.',
        };
    }
    return {
        notes: rows.map((row) => compact({
            by: row.author_name,
            initial: initialOf(row.author_name),
            written: agoText(row.minutes_ago === null ? null : Number(row.minutes_ago)),
            on_kiosk: row.pinned_to_kiosk ? true : null,
            words: row.content ? row.content.slice(0, WORDS_SENT) : null,
            photo: row.has_photo ? true : null,
            link: row.link_url,
            seen_by: seen.get(row.id) ?? [],
        })),
    };
};

/** A card for a new note. Nothing is read or written: the words are the person's. */
export const proposeCreateNote = (args: z.infer<typeof CreateNoteArgs>): ProposalOutcome => ({
    ok: true,
    proposal: {
        id: randomUUID(),
        kind: 'create_note',
        note: { content: args.content, pinToKiosk: args.pin_to_kiosk === true },
    },
});
