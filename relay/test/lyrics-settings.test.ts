import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';

let hosts = 600;

async function startRoom(ip: string): Promise<{ key: string; cookie: string }> {
	const response = await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': ip } });
	const key = /key=([A-Za-z0-9_-]+)$/.exec(response.headers.get('location') ?? '')![1];
	const cookies = response.headers.getSetCookie().map((line) => line.split(';')[0]);
	return { key, cookie: cookies.join('; ') };
}

describe("the host's lyrics settings", () => {
	it('starts on the default, keeps a change for the host only, and refuses unknown choices', async () => {
		const { key, cookie } = await startRoom(`10.0.6.${++hosts}`);
		const host = { cookie, 'x-songbird-key': key, 'content-type': 'application/json' };
		const read = async (headers: Record<string, string> = host) => SELF.fetch(`${ORIGIN}/api/lyrics/settings`, { headers });
		const change = (body: unknown, headers: Record<string, string> = host) =>
			SELF.fetch(`${ORIGIN}/api/lyrics/settings`, { method: 'POST', headers, body: JSON.stringify(body) });

		expect(await (await read()).json()).toEqual({ wordTiming: 'songbird-lrclib' });
		// A guest device can neither read nor change them.
		expect((await read({ cookie })).status).toBe(403);
		expect((await change({ wordTiming: 'songbird' }, { cookie, 'content-type': 'application/json' })).status).toBe(403);

		const changed = await change({ wordTiming: 'lrclib-first' });
		expect(await changed.json()).toEqual({ wordTiming: 'lrclib-first' });
		expect((await change({ wordTiming: 'whisper' })).status).toBe(400);
		expect(await (await read()).json()).toEqual({ wordTiming: 'lrclib-first' });
	});
});
