import { VastRental } from '../src/vast.ts';
import { resolveBundle } from '../src/worker-bundle.ts';
import { describe, expect, it } from 'vitest';
import { GpuAccountDesk, type GpuStorage } from '../src/gpu.ts';
import type { GpuProvider } from '../src/gpu-providers.ts';
import type { GpuAccount, GpuOffer, GpuRental } from '../../src/lib/core/ports.ts';

function memory(): GpuStorage & { data: Map<string, unknown> } {
	const data = new Map<string, unknown>();
	return {
		data,
		get: async <T>(key: string) => data.get(key) as T | undefined,
		put: async <T>(key: string, value: T) => void data.set(key, structuredClone(value))
	};
}

/** A provider that takes one key and knows one account. */
function fakeProvider(calls: string[]): GpuProvider {
	const rental = (key: string): GpuRental => ({
		id: 'fake',
		name: 'Fake GPUs',
		offers: async () => [] as GpuOffer[],
		start: async () => {
			throw new Error('not used');
		},
		status: async () => {
			throw new Error('not used');
		},
		stop: async () => undefined,
		list: async () => [],
		account: async (): Promise<GpuAccount | null> => {
			calls.push(`account ${key}`);
			if (key === 'unreachable-key') throw new TypeError('Network connection lost.');
			if (key === 'broken-provider') throw Object.assign(new Error('Vast.ai answered 500: oops'), { status: 500 });
			return key === 'good-key-123' ? { email: 'host@example.com', balance: 4.5, canDeleteKey: true } : null;
		},
		deleteKey: async () => void calls.push(`delete ${key}`)
	});
	return { id: 'vast', name: 'Fake GPUs', keyPage: 'https://example.com/keys', creditPage: 'https://example.com/credit', create: rental };
}

const call = (desk: GpuAccountDesk, method: string, path: string, body?: unknown) =>
	desk.handle(new Request(`https://relay.test${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }));

describe('the rented GPU account in the relay', () => {
	it('keeps a key only when the provider takes it, and never sends it back', async () => {
		const storage = memory();
		const calls: string[] = [];
		const desk = new GpuAccountDesk(storage, [fakeProvider(calls)]);
		expect((await (await call(desk, 'GET', '/api/gpu')).json()) as object).toMatchObject({ keySaved: false, phase: 'none' });

		const refused = await call(desk, 'POST', '/api/gpu/key', { key: 'wrong-key-123' });
		expect(refused.status).toBe(400);
		expect(await refused.json()).toMatchObject({ reason: 'refused', keySaved: false });
		const offline = await call(desk, 'POST', '/api/gpu/key', { key: 'unreachable-key' });
		expect(offline.status).toBe(502);
		expect(await offline.json()).toMatchObject({ reason: 'unreachable', detail: 'Network connection lost.' });
		expect(await (await call(desk, 'POST', '/api/gpu/key', { key: 'broken-provider' })).json()).toMatchObject({ reason: 'provider', detail: 'Vast.ai answered 500: oops' });
		expect(await (await call(desk, 'POST', '/api/gpu/key', { key: 'x' })).json()).toMatchObject({ reason: 'format' });

		const ok = await call(desk, 'POST', '/api/gpu/key', { key: 'good-key-123' });
		expect(ok.status).toBe(200);
		const text = await ok.text();
		expect(text).not.toContain('good-key-123');
		expect(JSON.parse(text)).toMatchObject({ keySaved: true, account: { email: 'host@example.com', balance: 4.5 } });
	});

	it('changes settings and refuses bad ones', async () => {
		const desk = new GpuAccountDesk(memory(), [fakeProvider([])]);
		const changed = await call(desk, 'POST', '/api/gpu/settings', { maxDollarsPerHour: 0.5 });
		expect(((await changed.json()) as { settings: { maxDollarsPerHour: number } }).settings.maxDollarsPerHour).toBe(0.5);
		expect((await call(desk, 'POST', '/api/gpu/settings', { maxDollarsPerHour: 'lots' })).status).toBe(400);
	});

	it('signs out, deleting the key at the provider when asked', async () => {
		const calls: string[] = [];
		const desk = new GpuAccountDesk(memory(), [fakeProvider(calls)]);
		await call(desk, 'POST', '/api/gpu/key', { key: 'good-key-123' });
		const out = await call(desk, 'DELETE', '/api/gpu/key?delete=1');
		expect(await out.json()).toMatchObject({ keySaved: false, deleted: true });
		expect(calls).toContain('delete good-key-123');
	});

	it('checks the account again once the last check is old', async () => {
		const calls: string[] = [];
		let now = 1_000;
		const desk = new GpuAccountDesk(memory(), [fakeProvider(calls)], () => now);
		await call(desk, 'POST', '/api/gpu/key', { key: 'good-key-123' });
		await call(desk, 'GET', '/api/gpu');
		expect(calls).toHaveLength(1);
		now += 60 * 60_000;
		await call(desk, 'GET', '/api/gpu');
		expect(calls).toHaveLength(2);
	});

	it('keeps a sign-out and a settings change made while the account was being checked', async () => {
		const calls: string[] = [];
		let now = 1_000;
		const storage = memory();
		const base = fakeProvider(calls);
		let answer: () => void = () => undefined;
		let slow = false;
		const provider: GpuProvider = {
			...base,
			create: (key) => {
				const rental = base.create(key);
				return {
					...rental,
					account: async () => {
						if (slow) await new Promise<void>((resolve) => (answer = resolve));
						return rental.account();
					}
				};
			}
		};
		const desk = new GpuAccountDesk(storage, [provider], () => now);
		await call(desk, 'POST', '/api/gpu/key', { key: 'good-key-123' });
		now += 60 * 60_000;
		slow = true;
		const checking = call(desk, 'GET', '/api/gpu');
		await new Promise((resolve) => setTimeout(resolve, 5));
		slow = false;
		await call(desk, 'POST', '/api/gpu/settings', { maxDollarsPerHour: 0.25 });
		await call(desk, 'DELETE', '/api/gpu/key');
		answer();
		expect(await (await checking).json()).toMatchObject({ keySaved: false, settings: { maxDollarsPerHour: 0.25 } });
		expect(await (await call(desk, 'GET', '/api/gpu')).json()).toMatchObject({ keySaved: false, settings: { maxDollarsPerHour: 0.25 } });
	});

	it('reads the credit again each minute, and on a fresh look after 10 seconds', async () => {
		const calls: string[] = [];
		let now = 1_000;
		const desk = new GpuAccountDesk(memory(), [fakeProvider(calls)], () => now);
		await call(desk, 'POST', '/api/gpu/key', { key: 'good-key-123' });
		now += 30_000;
		await call(desk, 'GET', '/api/gpu');
		expect(calls).toHaveLength(1);
		await call(desk, 'GET', '/api/gpu?fresh=1');
		expect(calls).toHaveLength(2);
		now += 5_000;
		await call(desk, 'GET', '/api/gpu?fresh=1');
		expect(calls).toHaveLength(2);
		now += 61_000;
		await call(desk, 'GET', '/api/gpu');
		expect(calls).toHaveLength(3);
	});

	it('gives the key to the night\'s room only, never to a page', async () => {
		const desk = new GpuAccountDesk(memory(), [fakeProvider([])]);
		expect((await desk.forRoom()).key).toBeNull();
		await call(desk, 'POST', '/api/gpu/key', { key: 'good-key-123' });
		const forRoom = await desk.forRoom();
		expect(forRoom).toMatchObject({ key: 'good-key-123', refused: false });
		expect(JSON.stringify(await (await call(desk, 'GET', '/api/gpu')).json())).not.toContain('good-key-123');
		// Starting and stopping machines is the room's (src/room.ts); the account desk does not know them.
		expect((await call(desk, 'POST', '/api/gpu/start')).status).toBe(404);
	});

	it('keeps what was learned about machines from night to night', async () => {
		const desk = new GpuAccountDesk(memory(), [fakeProvider([])]);
		expect(await desk.history()).toEqual({ machines: {}, hosts: {} });
		await desk.saveHistory({ machines: { '123': { readySeconds: 40, at: 5 } }, hosts: { '9': { failedAt: 6, why: 'slow' } } });
		expect((await desk.history()).machines['123'].readySeconds).toBe(40);
	});
});

describe('calling providers from a Worker', () => {
	it('calls fetch the way Workers allow, so no call fails before it is sent', async () => {
		// Here the network is closed, so each call fails, but never with "Illegal invocation".
		const reasons = await Promise.all([
			new VastRental('k'.repeat(64)).account().then(
				() => 'answered',
				(error: Error) => error.message
			),
			resolveBundle(['https://example.invalid/bundle.tar.gz']).then(
				() => 'answered',
				(error: Error) => error.message
			)
		]);
		for (const reason of reasons) expect(reason).not.toMatch(/illegal invocation/i);
	});
});
