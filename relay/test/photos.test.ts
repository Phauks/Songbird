import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { RoomState } from '../../src/lib/core/room/queue.ts';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';
/** The first bytes of a JPEG, then filler: enough for the file type check. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(2_000_000).fill(7)]);

let hosts = 200;

async function startRoom(): Promise<{ code: string; key: string; cookie: string }> {
	const response = await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': `10.0.3.${++hosts}` } });
	const key = /key=([A-Za-z0-9_-]+)$/.exec(response.headers.get('location') ?? '')![1];
	const cookie = response.headers.getSetCookie().map((line) => line.split(';')[0]).find((line) => line.startsWith('songbird_room='))!;
	return { code: cookie.split('=')[1], key, cookie };
}

/** The host's "Let guests send photos" switch, set straight in the room's storage. */
async function photosOn(code: string, on: boolean): Promise<void> {
	await runInDurableObject(env.ROOMS.get(env.ROOMS.idFromName(code)), async (room, state) => {
		const stored = (await state.storage.get<RoomState>('room'))!;
		await state.storage.put('room', { ...stored, display: { ...stored.display, guestPhotos: on } });
		(room as unknown as { room: RoomState | null }).room = null;
	});
}

describe('guest photos in the room', () => {
	it('takes a photo only while the host allows it, and shows it only to the host', async () => {
		const { code, key, cookie } = await startRoom();
		const send = (device: string) =>
			SELF.fetch(`${ORIGIN}/api/photos`, { method: 'POST', headers: { cookie, 'x-songbird-device': device, 'x-songbird-name': encodeURIComponent('Ana') }, body: JPEG });

		const off = await send('device-ana-1');
		expect(off.status).toBe(409);
		expect(await off.json()).toEqual({ problem: 'photos-off' });

		await photosOn(code, true);
		const sent = await send('device-ana-1');
		expect(sent.status).toBe(200);
		const { id } = (await sent.json()) as { id: string };
		expect((await (await send('device-ana-1')).json()) as object).toEqual({ problem: 'too-soon' });

		expect(await (await SELF.fetch(`${ORIGIN}/api/photos/mine?device=device-ana-1`, { headers: { cookie } })).json()).toEqual([{ id, state: 'waiting' }]);
		// A guest device can't list or open photos.
		expect((await SELF.fetch(`${ORIGIN}/api/photos`, { headers: { cookie } })).status).toBe(403);
		expect((await SELF.fetch(`${ORIGIN}/api/photos/file/${id}`, { headers: { cookie } })).status).toBe(403);

		const host = { cookie, 'x-songbird-key': key };
		const list = (await (await SELF.fetch(`${ORIGIN}/api/photos`, { headers: host })).json()) as { id: string; from: string; device?: string }[];
		expect(list).toHaveLength(1);
		expect(list[0]).toMatchObject({ id, from: 'Ana', state: 'waiting' });
		expect(list[0].device).toBeUndefined();

		const file = await SELF.fetch(`${ORIGIN}/api/photos/file/${id}`, { headers: host });
		expect(file.headers.get('content-type')).toBe('image/jpeg');
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(JPEG);

		expect((await SELF.fetch(`${ORIGIN}/api/photos/${id}`, { method: 'POST', headers: host, body: JSON.stringify({ state: 'declined' }) })).status).toBe(200);
		expect((await SELF.fetch(`${ORIGIN}/api/photos/file/${id}`, { headers: host })).status).toBe(404);

		expect((await SELF.fetch(`${ORIGIN}/api/photos`, { method: 'DELETE', headers: host })).status).toBe(200);
		expect(await (await SELF.fetch(`${ORIGIN}/api/photos`, { headers: host })).json()).toEqual([]);
	});

	it('refuses a photo from a device the host blocked', async () => {
		const { code, cookie } = await startRoom();
		await photosOn(code, true);
		await runInDurableObject(env.ROOMS.get(env.ROOMS.idFromName(code)), (_room, state) => state.storage.put('blocked', ['device-ben-1']));
		const send = (device: string) => SELF.fetch(`${ORIGIN}/api/photos`, { method: 'POST', headers: { cookie, 'x-songbird-device': device }, body: JPEG });
		const refused = await send('device-ben-1');
		expect(refused.status).toBe(403);
		expect(await refused.json()).toEqual({ problem: 'failed' });
		expect((await send('device-ana-1')).status).toBe(200);
	});
});
