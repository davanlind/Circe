// Shared Notes in the static demo: the D / M badge fields on each post and the
// Kiosk's Pinned Notes, kept like the server keeps them (lib/sharedNotes.ts).
import type { PinnedNote, PinnedNotesResponse } from '@openfamily/shared';

type Json = Record<string, unknown>;

const MAX_PINNED_ON_KIOSK = 6;

/** The demo authors' colours, as the Family page's members have them. */
const COLOURS: Readonly<Record<string, string>> = {
    Alex: '#2563EB',
    Sam: '#DB2777',
};

const initialOf = (name: unknown): string => {
    const first = typeof name === 'string' ? Array.from(name.trim())[0] : undefined;
    return first ? first.toLocaleUpperCase() : '?';
};

/** A post as the server sends it, with who wrote it the household's way. */
export const withAuthorLook = (post: Json): Json => ({
    pinned_to_kiosk: false,
    pinned_at: null,
    pinned_by_name: null,
    ...post,
    author_initial: initialOf(post.author_name),
    author_color: COLOURS[String(post.author_name)] ?? null,
});

const timeOf = (value: unknown): number => (typeof value === 'string' ? Date.parse(value) || 0 : 0);

/** GET /api/posts/pinned: most recently pinned first, at most six. */
export const demoPinnedNotes = (posts: readonly Json[]): PinnedNotesResponse => {
    const pinned = posts
        .map(withAuthorLook)
        .filter((post) => post.pinned_to_kiosk === true && post.pinned_at)
        .sort((a, b) => timeOf(b.pinned_at) - timeOf(a.pinned_at));
    return {
        notes: pinned.slice(0, MAX_PINNED_ON_KIOSK).map((post): PinnedNote => ({
            id: String(post.id),
            content: typeof post.content === 'string' && post.content.trim() ? post.content.trim() : null,
            imageUrl: (post.image_url as string | null) ?? null,
            linkUrl: (post.link_url as string | null) ?? null,
            author: {
                id: String(post.author_user_id),
                name: String(post.author_name),
                initial: String(post.author_initial),
                color: (post.author_color as string | null) ?? null,
                avatar: (post.author_avatar as string | null) ?? null,
            },
            createdAt: String(post.created_at),
            updatedAt: String(post.updated_at ?? post.created_at),
            pinnedAt: String(post.pinned_at),
            pinnedBy: post.pinned_by_name && post.pinned_by_name !== post.author_name
                ? { name: String(post.pinned_by_name), initial: initialOf(post.pinned_by_name) }
                : null,
        })),
        total: pinned.length,
        limit: MAX_PINNED_ON_KIOSK,
    };
};

/** PUT /api/posts/:id/pin. Pinning one already pinned keeps its place. */
export const pinDemoNote = (post: Json, pinned: boolean, by: string): Json => {
    if (!pinned) return { ...post, pinned_to_kiosk: false, pinned_at: null, pinned_by_name: null };
    if (post.pinned_to_kiosk === true) return post;
    return { ...post, pinned_to_kiosk: true, pinned_at: new Date().toISOString(), pinned_by_name: by };
};
