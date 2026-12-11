import { DEVICE_LIKES_KEY, isDeviceLiked, readDeviceLikes, setDeviceLike, writeDeviceLikes, type DeviceLike } from '#lib/core/songs/device-likes.ts';
import type { Song } from '#lib/core/songs/songs.ts';
import { account } from './account.svelte.ts';

/**
 * A guest's Liked songs (rules in src/lib/core/songs/device-likes.ts; Trevor, 2026-12-05: a guest's
 * heart saves on their own device, never the host's). Kept in the browser's own storage for this
 * site, so they are there in the next room joined from this device, and gone when the browser's
 * data for the site is cleared. A device that cannot keep data (private browsing in some browsers)
 * keeps them until the page closes.
 *
 * On a signed-in device they are the account's Liked songs instead (relay/src/sign-in.ts), so they
 * follow the person to every device (Trevor, 2026-12-11). The likes this device kept before it
 * signed in go into the account once, and then leave the device's storage.
 */
class DeviceLikes {
	list = $state<DeviceLike[]>([]);
	#loaded = false;
	#signedIn = false;

	/** Reads what the device kept, once, and follows a like made in another tab of this browser. */
	load(): void {
		if (this.#loaded) return;
		this.#loaded = true;
		this.list = this.#kept();
		globalThis.addEventListener?.('storage', (event) => {
			if (event.key === DEVICE_LIKES_KEY && !this.#signedIn) this.list = readDeviceLikes(event.newValue);
		});
		account.follow((view) => {
			this.#signedIn = view !== null;
			if (view) void this.#bringIn();
			else this.list = this.#kept();
		});
	}

	liked(song: Song): boolean {
		return isDeviceLiked(this.list, song);
	}

	like(song: Song, on: boolean): void {
		const before = this.list;
		this.list = setDeviceLike(before, song, on, Date.now());
		if (this.#signedIn) {
			// The like as the list keeps it: the new one when liking, the old one when unliking.
			const like = (on ? this.list : before).find((item) => isDeviceLiked([item], song));
			if (like) void this.#send([{ like, on }]);
			return;
		}
		this.#keep(this.list);
	}

	/** Adds the likes kept on this device to the account, then shows the account's. */
	async #bringIn(): Promise<void> {
		const kept = this.#kept();
		const likes = await this.#send(kept.map((like) => ({ like, on: true })));
		if (likes && kept.length) this.#keep(null);
	}

	async #send(changes: { like: DeviceLike; on: boolean }[]): Promise<DeviceLike[] | null> {
		try {
			const response = await fetch('/api/account/likes', changes.length ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ changes }) } : {});
			if (!response.ok) return null;
			const { likes } = (await response.json()) as { likes: unknown };
			const list = readDeviceLikes(JSON.stringify(likes));
			this.list = list;
			return list;
		} catch {
			// The relay cannot be reached: the heart shows until the page closes.
			return null;
		}
	}

	#kept(): DeviceLike[] {
		try {
			return readDeviceLikes(localStorage.getItem(DEVICE_LIKES_KEY));
		} catch {
			return [];
		}
	}

	#keep(list: readonly DeviceLike[] | null): void {
		try {
			if (list) localStorage.setItem(DEVICE_LIKES_KEY, writeDeviceLikes(list));
			else localStorage.removeItem(DEVICE_LIKES_KEY);
		} catch {
			// No storage, or it is full: the like still shows until the page closes.
		}
	}
}

export const deviceLikes = new DeviceLikes();
