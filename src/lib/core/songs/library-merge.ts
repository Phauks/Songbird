/**
 * Joining two libraries into one, for a device that signs in to an account after keeping a
 * library of its own (src/lib/core/accounts/accounts.ts). Nothing from either side is lost: the
 * account's songs, liked songs, sessions and playlists stay as they are, and the device's are
 * added where the account has none of the same.
 */
import { MAX_PLAYLISTS } from './playlists.ts';
import type { Favorite, Library, Night, SungEntry } from './library.ts';

export function mergeLibraries(account: Library, device: Library): Library {
	return {
		v: 1,
		songs: { ...device.songs, ...account.songs },
		favorites: mergeFavorites(account.favorites, device.favorites),
		nights: mergeNights(account.nights, device.nights),
		recap: account.recap,
		recapped: account.recapped ?? device.recapped,
		// Playlists keep their cap (playlists.ts): the account's first, then the device's that fit.
		playlists: [...account.playlists, ...device.playlists.filter((p) => !account.playlists.some((a) => a.id === p.id))].slice(0, MAX_PLAYLISTS)
	};
}

function mergeFavorites(account: readonly Favorite[], device: readonly Favorite[]): Favorite[] {
	const byKey = new Map(account.map((favorite) => [favorite.key, favorite]));
	for (const favorite of device) {
		const kept = byKey.get(favorite.key);
		if (!kept) byKey.set(favorite.key, favorite);
		else byKey.set(favorite.key, { ...kept, by: [...new Set([...kept.by, ...favorite.by])], at: Math.max(kept.at, favorite.at) });
	}
	return [...byKey.values()].sort((a, b) => b.at - a.at);
}

function mergeNights(account: readonly Night[], device: readonly Night[]): Night[] {
	const byId = new Map(account.map((night) => [night.id, night]));
	for (const night of device) {
		const kept = byId.get(night.id);
		if (!kept) byId.set(night.id, night);
		else
			byId.set(night.id, {
				...kept,
				startedAt: Math.min(kept.startedAt, night.startedAt),
				lastAt: Math.max(kept.lastAt, night.lastAt),
				sung: mergeSung(kept.sung, night.sung)
			});
	}
	return [...byId.values()].sort((a, b) => b.startedAt - a.startedAt);
}

function mergeSung(account: readonly SungEntry[], device: readonly SungEntry[]): SungEntry[] {
	const seen = new Set(account.map((entry) => `${entry.key} ${entry.at}`));
	return [...account, ...device.filter((entry) => !seen.has(`${entry.key} ${entry.at}`))].sort((a, b) => b.at - a.at);
}
