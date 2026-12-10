import { describe, expect, it } from 'vitest';
import { textUpTo } from '../src/body.ts';

const post = (body: BodyInit | null, headers: Record<string, string> = {}) => new Request('https://relay.test/x', { method: 'POST', body, headers });

describe('a request body read up to a size', () => {
	it('is the text when it fits', async () => {
		expect(await textUpTo(post('step bundle 44 88'), 100)).toBe('step bundle 44 88');
		expect(await textUpTo(post(null), 100)).toBe('');
	});

	it('is refused by the length it states, before any of it is read', async () => {
		expect(await textUpTo(post('short', { 'content-length': '5000' }), 100)).toBeNull();
	});

	it('is refused once more bytes arrive than allowed, whatever length it stated', async () => {
		const part = new Uint8Array(60).fill(97);
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(part);
				controller.enqueue(part);
				controller.close();
			}
		});
		const request = new Request('https://relay.test/x', { method: 'POST', body: stream, duplex: 'half' } as RequestInit);
		expect(await textUpTo(request, 100)).toBeNull();
	});
});
