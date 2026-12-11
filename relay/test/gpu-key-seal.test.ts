import { describe, expect, it } from 'vitest';
import { sealedGpuStorage } from '../src/gpu-key-seal.ts';
import type { GpuStorage } from '../src/gpu.ts';
import { keySeal } from '../../src/lib/core/accounts/key-seal.ts';

function memory(): GpuStorage & { data: Map<string, unknown> } {
	const data = new Map<string, unknown>();
	return {
		data,
		get: async <T>(key: string) => data.get(key) as T | undefined,
		put: async <T>(key: string, value: T) => void data.set(key, structuredClone(value))
	};
}

const SECRET = 'fedcba9876543210fedcba9876543210';

type Stored = { keys: Record<string, string>; settings: { provider: string } };

describe('the rented GPU key in storage', () => {
	it('is sealed when kept and opened when read', async () => {
		const raw = memory();
		const storage = sealedGpuStorage(raw, await keySeal(SECRET));
		await storage.put('gpu', { keys: { vast: 'vast-key-123' }, settings: { provider: 'vast' } });
		const kept = raw.data.get('gpu') as Stored;
		expect(kept.keys.vast).toMatch(/^sealed:v1:/);
		expect(JSON.stringify(kept)).not.toContain('vast-key-123');
		expect(kept.settings.provider).toBe('vast');
		expect((await storage.get<Stored>('gpu'))!.keys.vast).toBe('vast-key-123');
	});

	it('seals a key kept in the clear the first time it is read', async () => {
		const raw = memory();
		raw.data.set('gpu', { keys: { vast: 'old-key' }, settings: { provider: 'vast' } });
		const storage = sealedGpuStorage(raw, await keySeal(SECRET));
		expect((await storage.get<Stored>('gpu'))!.keys.vast).toBe('old-key');
		expect((raw.data.get('gpu') as Stored).keys.vast).toMatch(/^sealed:v1:/);
	});

	it('keeps keys as they are without a secret, and drops one that a changed secret cannot open', async () => {
		const raw = memory();
		await sealedGpuStorage(raw, null).put('gpu', { keys: { vast: 'plain' } });
		expect((raw.data.get('gpu') as Stored).keys.vast).toBe('plain');
		await sealedGpuStorage(raw, await keySeal(SECRET)).put('gpu', { keys: { vast: 'plain' } });
		expect((await sealedGpuStorage(raw, await keySeal(`${SECRET}2`)).get<Stored>('gpu'))!.keys).toEqual({});
		expect((await sealedGpuStorage(raw, null).get<Stored>('gpu'))!.keys).toEqual({});
	});

	it('leaves everything else the host keeps alone', async () => {
		const raw = memory();
		const storage = sealedGpuStorage(raw, await keySeal(SECRET));
		await storage.put('gpuHistory', { keys: { not: 'a key' } });
		expect(raw.data.get('gpuHistory')).toEqual({ keys: { not: 'a key' } });
	});
});
