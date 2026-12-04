import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';
/** A PNG's first bytes, then filler past one stored row, so the file is kept in parts. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(1_500_000).fill(3)]);
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);

let hosts = 400;

async function startRoom(): Promise<{ key: string; cookie: string }> {
	const response = await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': `10.0.4.${++hosts}` } });
	const key = /key=([A-Za-z0-9_-]+)$/.exec(response.headers.get('location') ?? '')![1];
	const cookies = response.headers.getSetCookie().map((line) => line.split(';')[0]);
	return { key, cookie: cookies.join('; ') };
}

describe("the host's pictures and loops", () => {
	it('keeps uploads for the host only, and removes them', async () => {
		const { key, cookie } = await startRoom();
		const host = { cookie, 'x-songbird-key': key };
		const upload = (body: Uint8Array, name: string, headers: Record<string, string> = host) =>
			SELF.fetch(`${ORIGIN}/api/pictures`, { method: 'POST', headers: { ...headers, 'x-songbird-name': encodeURIComponent(name) }, body });

		// A guest device can't add, list or open them.
		expect((await upload(PNG, 'a.png', { cookie })).status).toBe(403);
		expect((await SELF.fetch(`${ORIGIN}/api/pictures`, { headers: { cookie } })).status).toBe(403);

		const notPicture = await upload(new TextEncoder().encode('<svg></svg>'), 'x.svg');
		expect(notPicture.status).toBe(415);
		expect(await notPicture.json()).toEqual({ problem: 'not-a-picture' });

		const first = (await (await upload(PNG, 'C:\\Pictures\\beach day.png')).json()) as { picture: { name: string } };
		const second = (await (await upload(WEBM, 'loop.webm')).json()) as { picture: { name: string } };
		const { files } = (await (await SELF.fetch(`${ORIGIN}/api/pictures`, { headers: host })).json()) as { files: { name: string; title: string; kind: string; bytes: number }[] };
		expect(files.map(({ title, kind, bytes }) => ({ title, kind, bytes }))).toEqual([
			{ title: 'beach day.png', kind: 'image', bytes: PNG.length },
			{ title: 'loop.webm', kind: 'video', bytes: WEBM.length }
		]);

		const file = await SELF.fetch(`${ORIGIN}/api/pictures/file/${first.picture.name}`, { headers: host });
		expect(file.headers.get('content-type')).toBe('image/png');
		expect(new Uint8Array(await file.arrayBuffer())).toEqual(PNG);
		expect((await SELF.fetch(`${ORIGIN}/api/pictures/file/${first.picture.name}`, { headers: { cookie } })).status).toBe(403);

		expect((await SELF.fetch(`${ORIGIN}/api/pictures/file/${first.picture.name}`, { method: 'DELETE', headers: host })).status).toBe(200);
		expect((await SELF.fetch(`${ORIGIN}/api/pictures/file/${first.picture.name}`, { headers: host })).status).toBe(404);
		const left = (await (await SELF.fetch(`${ORIGIN}/api/pictures`, { headers: host })).json()) as { files: { name: string }[] };
		expect(left.files.map((picture) => picture.name)).toEqual([second.picture.name]);
	});
});
