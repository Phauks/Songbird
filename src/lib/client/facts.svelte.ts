import type { Fact } from '#lib/core/ports.ts';
import type { Song } from '#lib/core/songs/songs.ts';

interface FactsAnswer {
	facts: Fact[];
	fetchedAt: number | null;
	incomplete: string[];
}

/**
 * Facts for one song at a time, from the room on the relay (which collects and keeps them). Asking
 * for the same song again uses what was already fetched.
 */
export class SongFacts {
	facts = $state<Fact[]>([]);
	fetchedAt = $state<number | null>(null);
	loading = $state(false);
	songId = $state<string | null>(null);

	#cache = new Map<string, FactsAnswer>();

	async load(songId: string | null): Promise<void> {
		if (songId === this.songId) return;
		this.songId = songId;
		if (!songId) {
			this.facts = [];
			this.fetchedAt = null;
			return;
		}
		const cached = this.#cache.get(songId);
		if (cached) {
			this.facts = cached.facts;
			this.fetchedAt = cached.fetchedAt;
			return;
		}
		this.facts = [];
		this.loading = true;
		try {
			const response = await fetch(`/api/facts?song=${encodeURIComponent(songId)}`);
			const answer = (await response.json()) as FactsAnswer;
			if (!response.ok || !Array.isArray(answer.facts)) return;
			// Keep an answer with every source in, so a later visit does not ask again.
			if (!answer.incomplete?.length) this.#cache.set(songId, answer);
			if (this.songId === songId) {
				this.facts = answer.facts;
				this.fetchedAt = answer.fetchedAt;
			}
		} catch {
			// The room can't be reached: no facts this time.
		} finally {
			if (this.songId === songId) this.loading = false;
		}
	}

	/** Host only: asks the sources again. */
	async refresh(hostKey: string): Promise<void> {
		const songId = this.songId;
		if (!songId) return;
		this.loading = true;
		try {
			const response = await fetch(`/api/facts/refresh?song=${encodeURIComponent(songId)}`, {
				method: 'POST',
				headers: { 'x-songbird-key': hostKey }
			});
			const answer = (await response.json()) as FactsAnswer;
			if (!response.ok || !Array.isArray(answer.facts)) return;
			this.#cache.set(songId, answer);
			if (this.songId === songId) {
				this.facts = answer.facts;
				this.fetchedAt = answer.fetchedAt;
			}
		} catch {
			// Try again later.
		} finally {
			this.loading = false;
		}
	}
}

export interface LibraryFact {
	song: Song;
	fact: Fact;
}

/** Facts from songs already saved, for the idle facts channel. */
export async function libraryFacts(count = 24): Promise<LibraryFact[]> {
	try {
		const response = await fetch(`/api/facts/library?count=${count}`);
		const answer = (await response.json()) as { items?: LibraryFact[] };
		return Array.isArray(answer.items) ? answer.items : [];
	} catch {
		return [];
	}
}
