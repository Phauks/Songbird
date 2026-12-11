/**
 * The host object's storage as the rented GPU desk (src/gpu.ts) sees it, with every API key sealed
 * on the way in and opened on the way out (rules in src/lib/core/accounts/key-seal.ts). The seal's
 * secret is the Worker secret GPU_KEY_SECRET, which Trevor sets in the Cloudflare dashboard
 * (Workers and Pages > songbird-relay > Settings > Variables and Secrets, type Secret), never in
 * chat or in the repository (https://developers.cloudflare.com/workers/configuration/secrets/).
 *
 * A key stored in the clear, from before the secret was set, is sealed the first time it is read.
 * Until the secret is set, or while it is shorter than MIN_SECRET_LENGTH, keys stay in the clear as they were. A sealed key that does not open
 * (the secret was changed) counts as no key: the host signs in to the GPU provider again.
 */
import { isSealed, keySeal, MIN_SECRET_LENGTH, type KeySeal } from '../../src/lib/core/accounts/key-seal.ts';
import type { GpuStorage } from './gpu.ts';

const STORE_KEY = 'gpu';

interface WithKeys {
	keys?: Record<string, string>;
}

export function sealedGpuStorage(storage: GpuStorage, seal: KeySeal | null): GpuStorage {
	return {
		async get<T>(key: string): Promise<T | undefined> {
			const value = await storage.get<T>(key);
			if (key !== STORE_KEY || !value || !(value as WithKeys).keys) return value;
			const stored = (value as WithKeys).keys!;
			const keys: Record<string, string> = {};
			let inClear = false;
			for (const [provider, text] of Object.entries(stored)) {
				if (!text) continue;
				if (!isSealed(text)) {
					keys[provider] = text;
					inClear = true;
					continue;
				}
				const open = seal ? await seal.open(text) : null;
				if (open) keys[provider] = open;
				else console.log('[gpu] a stored key could not be opened; the host signs in again', provider);
			}
			const opened = { ...value, keys } as T;
			if (inClear && seal) {
				await this.put(key, opened);
				console.log('[gpu] sealed a key that was stored in the clear');
			}
			return opened;
		},
		async put<T>(key: string, value: T): Promise<void> {
			if (key !== STORE_KEY || !seal || !(value as WithKeys)?.keys) return storage.put(key, value);
			const keys: Record<string, string> = {};
			for (const [provider, text] of Object.entries((value as WithKeys).keys!)) if (text) keys[provider] = isSealed(text) ? text : await seal.seal(text);
			return storage.put(key, { ...value, keys } as T);
		}
	};
}

/** The seal for a secret, made once per secret: deriving the AES key costs a little each time. */
let made: { secret: string | undefined; seal: Promise<KeySeal | null> } | null = null;
export function sealFor(secret: string | undefined): Promise<KeySeal | null> {
	if (!made || made.secret !== secret) {
		// Said once per Worker start, so the logs show why keys are not sealed.
		if (secret && secret.trim().length < MIN_SECRET_LENGTH) console.log(`[gpu] GPU_KEY_SECRET is shorter than ${MIN_SECRET_LENGTH} characters, so keys are not sealed`);
		made = { secret, seal: keySeal(secret) };
	}
	return made!.seal;
}
