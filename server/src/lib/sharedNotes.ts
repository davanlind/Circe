import type { NoteAuthor, PinnedNote, PinnedNotesResponse } from '@openfamily/shared';
import { query as defaultQuery, type QueryFn } from '../db';

/**
 * Shared Notes (family_posts, the Posts page) and the Kiosk's Pinned Notes
 * (migration circe/0008). Who wrote a note is shown the household's way, a
 * D / M initial in the member's colour; any member pins a note to the wall
 * Kiosk or takes it down, and the Kiosk shows the most recently pinned first.
 *
 * The rules that decide what the Kiosk shows are plain functions
 * (selectPinnedNotes), so they are tested without a database.
 */

/** The Kiosk card stays glanceable: at most this many, the rest wait on the Posts page. */
export const MAX_PINNED_ON_KIOSK = 6;

/** A member colour as the Family page stores it. Anything else is not drawn. */
export const isMemberColor = (value: unknown): value is string =>
    typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim());

/** "D" for Dave: the first letter of the name, as a person would sign a note. */
export const initialOf = (name: unknown): string => {
    if (typeof name !== 'string') return '?';
    const first = Array.from(name.trim())[0];
    return first ? first.toLocaleUpperCase() : '?';
};

export const noteAuthor = (row: { id: unknown; name: unknown; color?: unknown; avatar?: unknown }): NoteAuthor => {
    const name = typeof row.name === 'string' && row.name.trim() ? row.name.trim() : '?';
    return {
        id: String(row.id ?? ''),
        name,
        initial: initialOf(name),
        color: isMemberColor(row.color) ? row.color.trim().toUpperCase() : null,
        avatar: typeof row.avatar === 'string' && row.avatar ? row.avatar : null,
    };
};

/** A row as loadPinnedNotes selects it. */
export interface PinnedNoteRow {
    id: string;
    content: string | null;
    image_url: string | null;
    link_url: string | null;
    created_at: string | Date;
    updated_at: string | Date;
    pinned_to_kiosk: boolean;
    pinned_at: string | Date | null;
    author_user_id: string;
    author_name: string | null;
    author_color: string | null;
    author_avatar: string | null;
    pinned_by: string | null;
    pinned_by_name: string | null;
}

const timeOf = (value: unknown): number => {
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'string' && value) {
        const time = Date.parse(value);
        return Number.isNaN(time) ? Number.NaN : time;
    }
    return Number.NaN;
};

const isoOf = (value: unknown): string => {
    if (value instanceof Date) return value.toISOString();
    return typeof value === 'string' ? value : '';
};

const hasText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/**
 * What the Kiosk shows, from the family's rows: only notes that are pinned
 * (with the time they were pinned) and have something to read or see; most
 * recently pinned first, then the newest note, then by id so that two screens
 * never disagree; at most `limit`. `total` counts every pinned note.
 */
export const selectPinnedNotes = (rows: readonly PinnedNoteRow[], limit = MAX_PINNED_ON_KIOSK): PinnedNotesResponse => {
    const pinned = rows.filter((row) => row.pinned_to_kiosk === true
        && Number.isFinite(timeOf(row.pinned_at))
        && (hasText(row.content) || hasText(row.image_url) || hasText(row.link_url)));
    const ordered = [...pinned].sort((a, b) =>
        (timeOf(b.pinned_at) - timeOf(a.pinned_at))
        || ((timeOf(b.created_at) || 0) - (timeOf(a.created_at) || 0))
        || a.id.localeCompare(b.id));
    const cap = Math.max(0, Math.floor(limit));
    return {
        notes: ordered.slice(0, cap).map((row): PinnedNote => ({
            id: row.id,
            content: hasText(row.content) ? row.content.trim() : null,
            imageUrl: hasText(row.image_url) ? row.image_url : null,
            linkUrl: hasText(row.link_url) ? row.link_url : null,
            author: noteAuthor({ id: row.author_user_id, name: row.author_name, color: row.author_color, avatar: row.author_avatar }),
            createdAt: isoOf(row.created_at),
            updatedAt: isoOf(row.updated_at),
            pinnedAt: isoOf(row.pinned_at),
            pinnedBy: row.pinned_by && row.pinned_by !== row.author_user_id && hasText(row.pinned_by_name)
                ? { name: row.pinned_by_name.trim(), initial: initialOf(row.pinned_by_name) }
                : null,
        })),
        total: pinned.length,
        limit: cap,
    };
};

/**
 * The member colour and photo of whoever wrote a note: the family member card
 * linked to that account (Family page), as the Posts page has always shown it.
 */
export const AUTHOR_LOOK_SQL = `LEFT JOIN LATERAL (
             SELECT avatar_url, color
             FROM family_members
             WHERE user_id = p.user_id
               AND linked_user_id = p.author_user_id
             ORDER BY created_at ASC
             LIMIT 1
         ) fm ON TRUE`;

/** The family's pinned notes, ready for the Kiosk. */
export const loadPinnedNotes = async (familyId: string, run: QueryFn = defaultQuery): Promise<PinnedNotesResponse> => {
    const result = await run(
        `SELECT
            p.id, p.content, p.image_url, p.link_url, p.created_at, p.updated_at,
            p.pinned_to_kiosk, p.pinned_at, p.pinned_by, p.author_user_id,
            u.name AS author_name,
            fm.color AS author_color,
            COALESCE(fm.avatar_url, u.avatar_url) AS author_avatar,
            pb.name AS pinned_by_name
         FROM family_posts p
         JOIN users u ON u.id = p.author_user_id
         LEFT JOIN users pb ON pb.id = p.pinned_by
         ${AUTHOR_LOOK_SQL}
         WHERE p.user_id = $1 AND p.pinned_to_kiosk
         ORDER BY p.pinned_at DESC
         LIMIT 50`,
        [familyId],
    );
    return selectPinnedNotes(result.rows as PinnedNoteRow[]);
};

/**
 * Pins a note to the Kiosk or takes it down. Pinning one already pinned keeps
 * its place (and who pinned it), so a double tap does not move it. Returns
 * false when the note is not the family's.
 */
export const setNotePinned = async (
    familyId: string,
    postId: string,
    pinned: boolean,
    actorId: string,
    run: QueryFn = defaultQuery,
): Promise<boolean> => {
    const result = await run(
        `UPDATE family_posts
         SET pinned_to_kiosk = $3::boolean,
             pinned_at = CASE WHEN $3::boolean THEN COALESCE(pinned_at, now()) ELSE NULL END,
             pinned_by = CASE WHEN $3::boolean THEN COALESCE(pinned_by, $4::uuid) ELSE NULL END
         WHERE id = $1 AND user_id = $2
         RETURNING id`,
        [postId, familyId, pinned, actorId],
    );
    return result.rows.length > 0;
};
