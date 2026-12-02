import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { app, query, registerWithPassword, resetState, startSuite, stopSuite } from './helpers';
import { issueAccessToken } from '../src/lib/authTokens';

// The chosen Smart Home devices against PostgreSQL (CI), with no Home Assistant
// connected: choosing, naming, ordering, pinning, and who may do it. The live
// connection and the commands are in smartHome.test.ts and smartHomeCommand.test.ts.

beforeAll(startSuite);
afterAll(stopSuite);

let parent: { token: string; user: { id: string } };
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

beforeEach(async () => {
    await resetState();
    parent = await registerWithPassword('parent@example.org');
});

const list = (token = parent.token) => request(app).get('/api/smart-home').set(bearer(token));
const put = (entityId: string, body: object = {}, token = parent.token) =>
    request(app).put(`/api/smart-home/entities/${entityId}`).set(bearer(token)).send(body);
const order = (entityIds: string[]) =>
    request(app).put('/api/smart-home/order').set(bearer(parent.token)).send({ entityIds });

interface Listed { entityId: string; label: string | null; room: string | null; pinToKiosk: boolean; state: unknown }
const ids = (body: { data: { entities: Listed[] } }) => body.data.entities.map((entity) => entity.entityId);

describe('the chosen devices', () => {
    it('start empty, on a family without Home Assistant', async () => {
        const answer = await list();
        expect(answer.status).toBe(200);
        expect(answer.body.data.entities).toEqual([]);
        expect(answer.body.data.status.connection).toBe('unconfigured');
        expect((await request(app).get('/api/smart-home')).status).toBe(401);
    });

    it('are added, then changed one field at a time', async () => {
        const added = await put('light.hallway', { room: ' Hall ' });
        expect(added.status).toBe(200);
        expect(added.body.data.entities[0]).toMatchObject({
            entityId: 'light.hallway', domain: 'light', label: null, room: 'Hall', pinToKiosk: false, displayOrder: 0, state: null,
        });

        await put('light.hallway', { label: 'Hallway glow' });
        await put('light.hallway', { pinToKiosk: true });
        const [kept] = (await list()).body.data.entities as Listed[];
        expect(kept).toMatchObject({ label: 'Hallway glow', room: 'Hall', pinToKiosk: true });

        // Blank is none; what is not sent stays.
        await put('light.hallway', { room: '   ' });
        const [cleared] = (await list()).body.data.entities as Listed[];
        expect(cleared).toMatchObject({ label: 'Hallway glow', room: null, pinToKiosk: true });
    });

    it('keep the order they are given, and one added meanwhile', async () => {
        for (const id of ['light.a', 'switch.b', 'scene.c']) await put(id);
        expect(ids((await order(['scene.c', 'light.a', 'switch.b'])).body)).toEqual(['scene.c', 'light.a', 'switch.b']);
        await put('lock.d');
        expect(ids((await list()).body)).toEqual(['scene.c', 'light.a', 'switch.b', 'lock.d']);
        expect(ids((await order(['switch.b', 'scene.c', 'light.a'])).body)).toEqual(['switch.b', 'scene.c', 'light.a', 'lock.d']);
        expect((await order(['switch.b', 'switch.b'])).status).toBe(400);
    });

    it('leave when removed', async () => {
        await put('light.a');
        await put('light.b');
        const left = await request(app).delete('/api/smart-home/entities/light.a').set(bearer(parent.token));
        expect(left.status).toBe(200);
        expect(ids(left.body)).toEqual(['light.b']);
    });

    it('refuse other domains, unknown fields and overlong names', async () => {
        expect((await put('alarm_control_panel.home')).status).toBe(400);
        expect((await put('light.a', { colour: 'red' })).status).toBe(400);
        expect((await put('light.a', { label: 'x'.repeat(81) })).status).toBe(400);
        expect(ids((await list()).body)).toEqual([]);
    });

    it('belong to one family', async () => {
        await put('light.a', { label: 'Ours' });
        const other = await registerWithPassword('neighbour@example.org');
        expect(ids((await list(other.token)).body)).toEqual([]);
        await put('light.a', { label: 'Theirs' }, other.token);
        expect((await list()).body.data.entities[0].label).toBe('Ours');
    });
});

describe('who may do what', () => {
    it('lets a child look and use, and only a parent choose', async () => {
        await put('lock.front_door');
        const created = await query(
            `INSERT INTO users (email, name, role, family_owner_id) VALUES ('child@example.org', 'Member', 'enfant', $1)
             RETURNING id, family_owner_id, token_version`,
            [parent.user.id],
        );
        const child = { token: issueAccessToken(created.rows[0]) };
        expect(ids((await list(child.token)).body)).toEqual(['lock.front_door']);
        expect((await put('light.a', {}, child.token)).status).toBe(403);
        expect((await request(app).get('/api/smart-home/discover').set(bearer(child.token))).status).toBe(403);
        expect((await request(app).delete('/api/smart-home/entities/lock.front_door').set(bearer(child.token))).status).toBe(403);
        // Allowed as far as Home Assistant, which is not there.
        const command = await request(app).post('/api/smart-home/command').set(bearer(child.token))
            .send({ entityId: 'lock.front_door', action: 'lock', confirmed: true });
        expect(command.status).toBe(503);
        expect(command.body.error).toBe('home_assistant_offline');
    });

    it('never moves a lock without the confirmation, nor anything not chosen', async () => {
        await put('lock.front_door');
        const send = (body: object) => request(app).post('/api/smart-home/command').set(bearer(parent.token)).send(body);
        expect((await send({ entityId: 'lock.front_door', action: 'unlock' })).status).toBe(428);
        expect((await send({ entityId: 'lock.back_door', action: 'unlock', confirmed: true })).status).toBe(404);
        expect((await send({ entityId: 'light.a', action: 'turn_on' })).status).toBe(404);
    });
});

it('removes the devices with the family', async () => {
    await put('light.a');
    await query('DELETE FROM users WHERE id = $1', [parent.user.id]);
    expect((await query('SELECT count(*)::int AS n FROM smart_home_entities')).rows[0].n).toBe(0);
});
