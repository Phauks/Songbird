/**
 * The account side of a host's own object (src/host.ts): the account's email and name, the devices
 * signed in to it, and bringing in a device's own data when that device signs in (rules in
 * src/lib/core/accounts/accounts.ts). A host object is the account: every device signed in to the
 * account reaches the same one, so the library, settings and rented GPU key it keeps follow the
 * person (Trevor, 2026-12-11).
 */
import { withSession, withoutSession, touchedSession, type AccountInfo, type AccountSession, type AccountView } from '../../src/lib/core/accounts/accounts.ts';
import { mergeLibraries } from '../../src/lib/core/songs/library-merge.ts';
import { setFavorite, songOf, upgradeLibrary, type Library } from '../../src/lib/core/songs/library.ts';
import type { DeviceLike } from '../../src/lib/core/songs/device-likes.ts';
import { parseScreens, withScreen } from '../../src/lib/core/screens/screens.ts';
import { readJson, writeJson } from './stored-json.ts';

const INFO_KEY = 'account';
const SESSIONS_KEY = 'sessions';
const LIBRARY = 'library';
const GPU_KEY = 'gpu';
/**
 * Kept apart when a device's data is brought in: the account's own details and sessions, the
 * library (merged on its own), and the host's pictures and loops, whose bytes are SQLite rows a
 * key listing does not reach (src/pictures.ts). A device's pictures stay behind: copying a
 * picture's bytes between objects is left for when someone needs it (our own choice).
 */
const NOT_BROUGHT = [INFO_KEY, SESSIONS_KEY, 'pictures'];
/** Most keys one storage call reads or writes (https://developers.cloudflare.com/durable-objects/api/storage-api/). */
const BATCH = 128;

/** What one device's host object holds, to be added to an account's. */
export interface DeviceData {
	library: unknown;
	entries: Record<string, unknown>;
}

interface GpuStoredLoose {
	keys?: Record<string, string>;
	account?: unknown;
	problem?: unknown;
}

export class AccountData {
	constructor(
		private readonly storage: DurableObjectStorage,
		private readonly now: () => number = Date.now
	) {}

	async info(): Promise<AccountInfo | null> {
		return (await this.storage.get<AccountInfo>(INFO_KEY)) ?? null;
	}

	/** Makes this object an account, or keeps it one; the name is kept when it already has one. */
	async start(email: string, name: string): Promise<void> {
		const had = await this.info();
		await this.storage.put(INFO_KEY, had ? { ...had, email } : ({ email, name, at: this.now() } satisfies AccountInfo));
	}

	async rename(name: string): Promise<void> {
		const had = await this.info();
		if (had) await this.storage.put(INFO_KEY, { ...had, name });
	}

	async sessions(): Promise<AccountSession[]> {
		return (await this.storage.get<AccountSession[]>(SESSIONS_KEY)) ?? [];
	}

	async addSession(id: string, device: string): Promise<void> {
		const now = this.now();
		await this.storage.put(SESSIONS_KEY, withSession(await this.sessions(), { id, device, at: now, lastAt: now }));
	}

	/** Whether this device is still signed in; notes that it was used, at most once a day. */
	async hasSession(id: string): Promise<boolean> {
		if (!(await this.info())) return false;
		const sessions = await this.sessions();
		if (!sessions.some((s) => s.id === id)) return false;
		const touched = touchedSession(sessions, id, this.now());
		if (touched) await this.storage.put(SESSIONS_KEY, touched);
		return true;
	}

	async endSession(id: string): Promise<void> {
		await this.storage.put(SESSIONS_KEY, withoutSession(await this.sessions(), id));
	}

	/** Everything a device's object holds that an account can take in. */
	async export(): Promise<DeviceData> {
		const entries: Record<string, unknown> = {};
		for (const [key, value] of await this.storage.list()) {
			if (NOT_BROUGHT.includes(key) || key === `${LIBRARY}:pieces` || key.startsWith(`${LIBRARY}:`)) continue;
			entries[key] = value;
		}
		return { library: await readJson(this.storage, LIBRARY), entries };
	}

	/**
	 * Adds a device's data: its library joins the account's (mergeLibraries), its rented GPU key
	 * is added for a provider the account has no key for, its screens join the account's, and
	 * anything else (settings, song facts, saved parts and recordings) is taken where the account
	 * has none of its own.
	 */
	async bringIn(device: DeviceData): Promise<void> {
		const library = mergeLibraries(upgradeLibrary(await readJson(this.storage, LIBRARY)), upgradeLibrary(device.library));
		await writeJson(this.storage, LIBRARY, library);
		const keys = Object.keys(device.entries);
		const missing: Record<string, unknown> = {};
		for (let i = 0; i < keys.length; i += BATCH) {
			const batch = keys.slice(i, i + BATCH);
			const have = await this.storage.get(batch);
			for (const key of batch) {
				const theirs = device.entries[key];
				const ours = have.get(key);
				if (key === GPU_KEY && ours !== undefined) missing[key] = withDeviceKeys(ours as GpuStoredLoose, theirs as GpuStoredLoose);
				else if (key === 'screens' && ours !== undefined) missing[key] = parseScreens(theirs).reduce(withScreen, parseScreens(ours));
				else if (ours === undefined) missing[key] = theirs;
			}
		}
		const toWrite = Object.keys(missing);
		for (let i = 0; i < toWrite.length; i += BATCH) await this.storage.put(Object.fromEntries(toWrite.slice(i, i + BATCH).map((key) => [key, missing[key]])));
	}

	/** Deletes everything this object keeps: the account, its library, settings, key and pictures. */
	async deleteAll(): Promise<void> {
		await this.storage.deleteAll();
	}

	/** The account as its Settings > Account section shows it. */
	async view(currentSession: string): Promise<AccountView | null> {
		const info = await this.info();
		if (!info) return null;
		const library = upgradeLibrary(await readJson(this.storage, LIBRARY));
		const gpu = await this.storage.get<GpuStoredLoose>(GPU_KEY);
		return {
			signedIn: true,
			email: info.email,
			name: info.name,
			devices: (await this.sessions()).map((s) => ({ ...s, current: s.id === currentSession })),
			saved: { liked: library.favorites.length, playlists: library.playlists.length, sessions: library.nights.length, gpuKey: Object.values(gpu?.keys ?? {}).some(Boolean) }
		};
	}

	/** The account's liked songs, the shape a guest device keeps them in (src/lib/core/songs/device-likes.ts). */
	async likes(): Promise<DeviceLike[]> {
		const library = upgradeLibrary(await readJson(this.storage, LIBRARY));
		return library.favorites.flatMap((favorite) => {
			const song = library.songs[favorite.key];
			return song ? [{ song, at: favorite.at }] : [];
		});
	}

	/** Likes or unlikes songs from a guest device, in the same Liked songs the account sees when it hosts. */
	async like(changes: readonly { like: DeviceLike; on: boolean }[]): Promise<DeviceLike[]> {
		const info = await this.info();
		if (!info) return [];
		let library: Library = upgradeLibrary(await readJson(this.storage, LIBRARY));
		for (const { like, on } of changes) library = setFavorite(library, songOf(like.song), info.name, on, like.at);
		await writeJson(this.storage, LIBRARY, library);
		return this.likes();
	}
}

/** The account's GPU store with a device's key added for any provider the account has none for. */
function withDeviceKeys(ours: GpuStoredLoose, theirs: GpuStoredLoose): GpuStoredLoose {
	const added = Object.entries(theirs.keys ?? {}).filter(([provider, key]) => key && !ours.keys?.[provider]);
	if (!added.length) return ours;
	// The account's status said "no key"; it is checked again the next time the GPU card asks.
	return { ...ours, keys: { ...ours.keys, ...Object.fromEntries(added) }, account: undefined, problem: undefined };
}

