/**
 * The `SecretStore` port on the system keychain: Keychain on a Mac, Credential Manager on Windows
 * and libsecret (GNOME Keyring, KWallet) on Linux, through Bun.secrets
 * (https://bun.com/docs/runtime/secrets). Secrets never go into Songbird's data folder or its log.
 *
 * A Songbird Box may have no keychain at all; then an environment variable can carry the secret
 * (`SONGBIRD_SECRET_<NAME>`, for example SONGBIRD_SECRET_VAST_API_KEY), and saving from the
 * admin screen says it cannot.
 */
import type { SecretStore } from '../src/lib/core/ports.ts';

const SERVICE = 'Songbird';

export function secretEnvName(name: string): string {
	return `SONGBIRD_SECRET_${name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
}

export class OsSecrets implements SecretStore {
	async get(name: string): Promise<string | null> {
		const fromEnv = process.env[secretEnvName(name)];
		if (fromEnv) return fromEnv;
		try {
			return await Bun.secrets.get({ service: SERVICE, name });
		} catch {
			return null;
		}
	}

	async set(name: string, value: string): Promise<void> {
		await Bun.secrets.set({ service: SERVICE, name, value });
	}

	async delete(name: string): Promise<boolean> {
		try {
			return await Bun.secrets.delete({ service: SERVICE, name });
		} catch {
			return false;
		}
	}
}

/** For tests and for running without a keychain: secrets live only in memory. */
export class MemorySecrets implements SecretStore {
	readonly #values = new Map<string, string>();
	async get(name: string) {
		return this.#values.get(name) ?? null;
	}
	async set(name: string, value: string) {
		this.#values.set(name, value);
	}
	async delete(name: string) {
		return this.#values.delete(name);
	}
}
