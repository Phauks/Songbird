/**
 * One host's own data, kept from night to night: favorites, song history and the recap
 * (src/lib/core/songs/library.ts), and for song suggestions the host's settings, singers' voices
 * and an optional Last.fm key (src/suggestions.ts). Named by a hash of the host id in the host's browser cookie
 * (`songbird_host`), so only that browser's nights reach it (plan step 2,
 * https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). The night's room (src/room.ts) reads it when
 * it wakes and writes it after each change; the rules run there, not here.
 *
 * The rented GPU account (key, settings) is here too (src/gpu.ts); the room passes the host page's
 * /api/gpu requests on after checking the host key.
 */
import { DurableObject } from 'cloudflare:workers';
import { upgradeLibrary, type Library } from '../../src/lib/core/songs/library.ts';
import type { Env } from './index.ts';
import type { SuggestStored } from './suggestions.ts';
import { readJson, writeJson } from './stored-json.ts';
import { GpuAccountDesk } from './gpu.ts';

export class Host extends DurableObject<Env> {
	/** Only the room calls this, for /api/gpu requests it has checked are from the host. */
	async fetch(request: Request): Promise<Response> {
		return new GpuAccountDesk(this.ctx.storage).handle(request);
	}

	async library(): Promise<Library> {
		return upgradeLibrary(await readJson(this.ctx.storage, 'library'));
	}

	async saveLibrary(library: Library): Promise<void> {
		await writeJson(this.ctx.storage, 'library', library);
	}

	async suggestions(): Promise<SuggestStored> {
		const stored = await this.ctx.storage.get<unknown>(['suggest:settings', 'suggest:lastfmKey']);
		return {
			settings: stored.get('suggest:settings') ?? null,
			voices: await readJson(this.ctx.storage, 'suggest:voices'),
			lastfmKey: (stored.get('suggest:lastfmKey') as string | undefined) ?? ''
		};
	}

	async saveSuggestions<K extends keyof SuggestStored>(what: K, value: SuggestStored[K]): Promise<void> {
		// Voices grow with every singer, so they are kept in pieces like the library.
		if (what === 'voices') return writeJson(this.ctx.storage, 'suggest:voices', value);
		await this.ctx.storage.put(`suggest:${what}`, value);
	}
}
