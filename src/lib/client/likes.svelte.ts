import { DEVICE_LIKES_KEY, isDeviceLiked, readDeviceLikes, setDeviceLike, writeDeviceLikes, type DeviceLike } from '#lib/core/songs/device-likes.ts';
import type { Song } from '#lib/core/songs/songs.ts';

/**
 * A guest's Liked songs on this device (rules in src/lib/core/songs/device-likes.ts; Trevor,
 * 2026-12-05: a guest's heart saves on their own device, never the host's). Kept in the browser's
 * own storage for this site, so they are there in the next room joined from this device, and
 * gone when the browser's data for the site is cleared. A device that cannot keep data (private
 * browsing in some browsers) keeps them until the page closes.
 */
class DeviceLikes {
	list = $state<DeviceLike[]>([]);
	#loaded = false;

	/** Reads what the device kept, once, and follows a like made in another tab of this browser. */
	load(): void {
		if (this.#loaded) return;
		this.#loaded = true;
		try {
			this.list = readDeviceLikes(localStorage.getItem(DEVICE_LIKES_KEY));
		} catch {
			// No storage: the likes live for this page only.
		}
		globalThis.addEventListener?.('storage', (event) => {
			if (event.key === DEVICE_LIKES_KEY) this.list = readDeviceLikes(event.newValue);
		});
	}

	liked(song: Song): boolean {
		return isDeviceLiked(this.list, song);
	}

	like(song: Song, on: boolean): void {
		this.list = setDeviceLike(this.list, song, on, Date.now());
		try {
			localStorage.setItem(DEVICE_LIKES_KEY, writeDeviceLikes(this.list));
		} catch {
			// No storage, or it is full: the like still shows until the page closes.
		}
	}
}

export const deviceLikes = new DeviceLikes();
