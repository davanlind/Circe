import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Shared Notes and the Kiosk's Pinned Notes without a database: which notes
// the wall shows and in what order, the D / M badge, the pin SQL, and the
// pin endpoint's checks. PostgreSQL is a fake that records every call.

const FAMILY = '11111111-1111-4111-8111-111111111111';
const DAVE = FAMILY;
const SAM = '22222222-2222-4222-8222-222222222222';
const NOTE = '33333333-3333-4333-8333-333333333333';

const fakeDb = vi.hoisted(() => ({
    calls: [] as Array<{ text: string; params: unknown[] }>,
    updated: [] as Array<{ id: string }>,
    posts: [] as Array<Record<string, unknown>>,
}));

vi.mock('pg', () => {
    const answer = async (text: string, params: unknown[] = []) => {
        fakeDb.calls.push({ text: text.replace(/\s+/g, ' ').trim(), params });
        if (/^\s*UPDATE family_posts/i.test(text)) return { rows: fakeDb.updated, rowCount: fakeDb.updated.length };
        if (/FROM family_posts/i.test(text)) return { rows: fakeDb.posts, rowCount: fakeDb.posts.length };
        return { rows: [], rowCount: 0 };
    };
    class Pool {
        on() { return this; }
        async query(text: string, params?: unknown[]) { return answer(text, params); }
        async connect() { return { query: answer, release: () => undefined }; }
        async end() { /* nothing to close */ }
    }
    return { Pool, types: { setTypeParser: () => undefined }, default: { Pool } };
});

const sockets = vi.hoisted(() => ({ sent: [] as Array<{ familyId: string; message: unknown }> }));
vi.mock('../src/lib/broadcaster', async (original) => ({
    ...(await original<typeof import('../src/lib/broadcaster')>()),
    broadcast: (familyId: string, message: unknown) => { sockets.sent.push({ familyId, message }); },
}));

vi.mock('../src/middleware/auth', async (original) => ({
    ...(await original<typeof import('../src/middleware/auth')>()),
    authMiddleware: (req: any, _res: any, next: () => void) => {
        req.userId = FAMILY;
        req.actualUserId = SAM;
        return next();
    },
}));

import postRoutes from '../src/routes/posts';
import {
    initialOf,
    isMemberColor,
    loadPinnedNotes,
    MAX_PINNED_ON_KIOSK,
    noteAuthor,
    selectPinnedNotes,
    setNotePinned,
    type PinnedNoteRow,
} from '../src/lib/sharedNotes';

const row = (over: Partial<PinnedNoteRow> = {}): PinnedNoteRow => ({
    id: NOTE,
    content: 'Sam, the parcel is on the bench.',
    image_url: null,
    link_url: null,
    created_at: '2026-12-04T08:00:00',
    updated_at: '2026-12-04T08:00:00',
    pinned_to_kiosk: true,
    pinned_at: '2026-12-04T09:00:00Z',
    author_user_id: DAVE,
    author_name: 'Dave',
    author_color: '#2563eb',
    author_avatar: null,
    pinned_by: DAVE,
    pinned_by_name: 'Dave',
    ...over,
});

const app = express();
app.use(express.json());
app.use('/api/posts', postRoutes);

beforeEach(() => {
    fakeDb.calls.length = 0;
    fakeDb.updated = [];
    fakeDb.posts = [];
    sockets.sent.length = 0;
});

// ─── Who wrote it ────────────────────────────────────────────────────────────

describe('the D / M badge', () => {
    it('signs with the first letter of the name, as a person would', () => {
        expect(initialOf('Dave')).toBe('D');
        expect(initialOf('  mia ')).toBe('M');
        expect(initialOf('Élodie')).toBe('É');
        expect(initialOf('')).toBe('?');
        expect(initialOf(null)).toBe('?');
    });

    it('only takes a member colour the Family page could have saved', () => {
        expect(isMemberColor('#2563eb')).toBe(true);
        expect(isMemberColor('red')).toBe(false);
        expect(isMemberColor('#fff')).toBe(false);
        expect(isMemberColor('#2563eb; background: url(x)')).toBe(false);
        expect(noteAuthor({ id: DAVE, name: ' Dave ', color: '#2563eb', avatar: '' }))
            .toEqual({ id: DAVE, name: 'Dave', initial: 'D', color: '#2563EB', avatar: null });
        expect(noteAuthor({ id: SAM, name: '', color: 'javascript:alert(1)' })).toMatchObject({ name: '?', initial: '?', color: null });
    });
});

// ─── What the Kiosk shows ────────────────────────────────────────────────────

describe('the Kiosk\'s pinned notes', () => {
    it('show only pinned notes that have something to read or see', () => {
        const { notes, total } = selectPinnedNotes([
            row({ id: 'a' }),
            row({ id: 'b', pinned_to_kiosk: false, pinned_at: null }),
            row({ id: 'c', pinned_at: null }),
            row({ id: 'd', content: '   ', image_url: null, link_url: null }),
            row({ id: 'e', content: null, image_url: '/uploads/photo.jpg' }),
            row({ id: 'f', content: null, link_url: 'https://example.com' }),
            row({ id: 'g', pinned_at: 'not a time' }),
        ]);
        expect(notes.map((note) => note.id)).toEqual(['a', 'e', 'f']);
        expect(total).toBe(3);
    });

    it('put the most recently pinned first, then the newest note, then by id', () => {
        const { notes } = selectPinnedNotes([
            row({ id: 'old-pin', pinned_at: '2026-12-01T09:00:00Z' }),
            row({ id: 'z-same', pinned_at: '2026-12-03T09:00:00Z', created_at: '2026-12-02T08:00:00' }),
            row({ id: 'a-same', pinned_at: '2026-12-03T09:00:00Z', created_at: '2026-12-02T08:00:00' }),
            row({ id: 'newer-note', pinned_at: '2026-12-03T09:00:00Z', created_at: '2026-12-03T08:00:00' }),
            row({ id: 'latest-pin', pinned_at: new Date('2026-12-04T10:00:00Z') }),
        ]);
        expect(notes.map((note) => note.id)).toEqual(['latest-pin', 'newer-note', 'a-same', 'z-same', 'old-pin']);
        expect(notes[0].pinnedAt).toBe('2026-12-04T10:00:00.000Z');
    });

    it('keep to the limit, and count every pinned note', () => {
        const rows = Array.from({ length: 9 }, (_, i) => row({ id: `n${i}`, pinned_at: `2026-12-0${i + 1}T09:00:00Z` }));
        const shown = selectPinnedNotes(rows);
        expect(shown.notes).toHaveLength(MAX_PINNED_ON_KIOSK);
        expect(shown.notes[0].id).toBe('n8');
        expect(shown).toMatchObject({ total: 9, limit: MAX_PINNED_ON_KIOSK });
        expect(selectPinnedNotes(rows, 2).notes.map((note) => note.id)).toEqual(['n8', 'n7']);
        expect(selectPinnedNotes(rows, -1).notes).toEqual([]);
    });

    it('say who pinned a note only when it was not its author', () => {
        const [byAuthor, bySam, unnamed] = selectPinnedNotes([
            row({ id: 'a', pinned_at: '2026-12-04T09:00:03Z' }),
            row({ id: 'b', pinned_at: '2026-12-04T09:00:02Z', pinned_by: SAM, pinned_by_name: 'Sam' }),
            row({ id: 'c', pinned_at: '2026-12-04T09:00:01Z', pinned_by: SAM, pinned_by_name: null }),
        ]).notes;
        expect(byAuthor.pinnedBy).toBeNull();
        expect(bySam.pinnedBy).toEqual({ name: 'Sam', initial: 'S' });
        expect(unnamed.pinnedBy).toBeNull();
    });

    it('trim the words and carry the author\'s badge', () => {
        const [note] = selectPinnedNotes([row({ content: '  Bins out tonight  ' })]).notes;
        expect(note).toMatchObject({
            content: 'Bins out tonight',
            imageUrl: null,
            linkUrl: null,
            author: { id: DAVE, name: 'Dave', initial: 'D', color: '#2563EB' },
            createdAt: '2026-12-04T08:00:00',
        });
    });

    it('are read for the family only, most recently pinned first', async () => {
        fakeDb.posts = [row()];
        const answer = await loadPinnedNotes(FAMILY);
        expect(answer.notes).toHaveLength(1);
        const [call] = fakeDb.calls;
        expect(call.params).toEqual([FAMILY]);
        expect(call.text).toContain('WHERE p.user_id = $1 AND p.pinned_to_kiosk');
        expect(call.text).toContain('ORDER BY p.pinned_at DESC');
    });
});

// ─── Pinning ─────────────────────────────────────────────────────────────────

describe('pinning a note', () => {
    it('keeps a note\'s place and who pinned it when it is pinned twice, and clears both when taken down', async () => {
        const run = vi.fn(async () => ({ rows: [{ id: NOTE }], rowCount: 1 }) as any);
        expect(await setNotePinned(FAMILY, NOTE, true, SAM, run)).toBe(true);
        const [sql, params] = run.mock.calls[0] as unknown as [string, unknown[]];
        expect(params).toEqual([NOTE, FAMILY, true, SAM]);
        expect(sql).toContain('COALESCE(pinned_at, now())');
        expect(sql).toContain('COALESCE(pinned_by, $4::uuid)');
        expect(sql).toMatch(/ELSE NULL END,\s+pinned_by/);
        expect(sql).toContain('WHERE id = $1 AND user_id = $2');
    });

    it('says when the note is not the family\'s', async () => {
        const run = vi.fn(async () => ({ rows: [], rowCount: 0 }) as any);
        expect(await setNotePinned(FAMILY, NOTE, false, SAM, run)).toBe(false);
    });
});

describe('PUT /api/posts/:id/pin', () => {
    it.each([
        ['no body', NOTE, undefined],
        ['a string', NOTE, { pinned: 'yes' }],
        ['an extra field', NOTE, { pinned: true, pinned_at: '2020-01-01' }],
        ['a note id that is not one', 'not-an-id', { pinned: true }],
    ])('refuses %s', async (_what, id, body) => {
        const response = await request(app).put(`/api/posts/${id}/pin`).send(body as object);
        expect(response.status).toBe(400);
        expect(fakeDb.calls).toEqual([]);
        expect(sockets.sent).toEqual([]);
    });

    it('answers 404 for a note of another family, and tells no screen', async () => {
        const response = await request(app).put(`/api/posts/${NOTE}/pin`).send({ pinned: true });
        expect(response.status).toBe(404);
        expect(sockets.sent).toEqual([]);
    });

    it('pins as the person who tapped, then tells the Kiosk and the other screens', async () => {
        fakeDb.updated = [{ id: NOTE }];
        fakeDb.posts = [{ ...row(), user_id: FAMILY, pinned_by_name: 'Sam', author_color: 'nope' }];
        const response = await request(app).put(`/api/posts/${NOTE}/pin`).send({ pinned: true });
        expect(response.status).toBe(200);
        expect(fakeDb.calls[0].params).toEqual([NOTE, FAMILY, true, SAM]);
        expect(response.body.data).toMatchObject({ id: NOTE, pinned_to_kiosk: true, author_initial: 'D', author_color: null, is_own: false });
        expect(sockets.sent).toEqual([{ familyId: FAMILY, message: { type: 'update', entity: 'posts', action: 'updated' } }]);
    });
});
