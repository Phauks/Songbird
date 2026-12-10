import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { withPageHeaders } from '../src/page-headers.ts';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';

describe('page headers', () => {
	it('go on a page: no framing by other sites, no type guessing, no address told to links out', () => {
		const page = withPageHeaders(new Response('<p>hi</p>', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }));
		expect(page.status).toBe(404);
		expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
		expect(page.headers.get('x-frame-options')).toBe('DENY');
		expect(page.headers.get('x-content-type-options')).toBe('nosniff');
		expect(page.headers.get('referrer-policy')).toBe('same-origin');
		expect(page.headers.get('cache-control')).toBe('no-store');
	});

	it('leave every other answer as it is', () => {
		const json = Response.json({ ok: true });
		expect(withPageHeaders(json)).toBe(json);
		const none = new Response(null, { status: 302, headers: { location: '/' } });
		expect(withPageHeaders(none)).toBe(none);
	});

	it('are on the room-code page the relay serves', async () => {
		const response = await SELF.fetch(`${ORIGIN}/host`);
		expect(response.headers.get('content-type')).toContain('text/html');
		expect(response.headers.get('x-frame-options')).toBe('DENY');
		expect(response.headers.get('content-security-policy')).toContain("form-action 'self'");
	});
});

describe('open lookups', () => {
	it('answer an address only so many times a minute', async () => {
		const ask = () => SELF.fetch(`${ORIGIN}/api/art`, { headers: { 'cf-connecting-ip': '10.0.9.1' } });
		const statuses = new Set<number>();
		for (let i = 0; i < 600; i++) statuses.add((await ask()).status);
		expect(statuses.has(429)).toBe(false);
		expect((await ask()).status).toBe(429);
		// Another address is not held back.
		expect((await SELF.fetch(`${ORIGIN}/api/art`, { headers: { 'cf-connecting-ip': '10.0.9.2' } })).status).not.toBe(429);
	});
});
