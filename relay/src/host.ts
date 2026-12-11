/**
 * One host's own data, kept from night to night: favorites, song history and the recap
 * (src/lib/core/songs/library.ts), and for song suggestions the host's settings, singers' voices
 * (src/suggestions.ts). Named by a hash of the host id in the host's browser cookie
 * (`songbird_host`), so only that browser's nights reach it (plan step 2,
 * https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). The night's room (src/room.ts) reads it when
 * it wakes and writes it after each change; the rules run there, not here.
 *
 * The rented GPU account (key, settings, what was learned about machines) is here too
 * (src/gpu.ts); the room passes the host page's /api/gpu requests on after checking the host
 * key, and asks for the key itself only to rent (src/machines.ts). So are the Audio processing
 * switches (which prep steps run, src/lib/core/prep/prep.ts), and the parts the host saved for
 * duets and groups, by song id: parts belong to the song, so they stay from room to room. So does
 * the recording the host picked for a song (src/recordings.ts), and so do
 * each song's facts (src/facts.ts). So are the screens the host added to show the Soundstage (src/screens.ts),
 * which each later room invites again. And the host's lyrics settings (src/lyrics-settings.ts).
 *
 * A host object is also an account (src/sign-in.ts, src/account-data.ts; Trevor, 2026-12-11): once
 * someone signs in, every device signed in to the account reaches this same object, so all of the
 * above follows them. Guests can have one too, for their Liked songs.
 */
import { DurableObject } from 'cloudflare:workers';
import { libraryView, ownSung, recordSung, upgradeLibrary, type Library, type NightView, type SungExtras } from '../../src/lib/core/songs/library.ts';
import type { QueueEntry } from '../../src/lib/core/room/queue.ts';
import type { Env } from './index.ts';
import type { SuggestStored } from './suggestions.ts';
import { readJson, writeJson } from './stored-json.ts';
import { GpuAccountDesk } from './gpu.ts';
import { sealedGpuStorage, sealFor } from './gpu-key-seal.ts';
import type { GpuHistory } from '../../src/lib/core/prep/gpu-history.ts';
import type { HostGpu } from './machines.ts';
import { parseSongParts, type SongParts } from '../../src/lib/core/lyrics/parts.ts';
import { parseSongFacts, type SongFacts } from '../../src/lib/core/songs/facts.ts';
import { parseRecording, type Recording } from '../../src/lib/core/prep/recording.ts';
import { upgradeLyricsSettings, type LyricsSettings } from '../../src/lib/core/lyrics/word-timing.ts';
import { upgradeSongPartsSettings, type SongPartsSettings } from '../../src/lib/core/prep/separation-model.ts';
import { parseScreens, withScreen, withScreenSound, type ScreenInfo } from '../../src/lib/core/screens/screens.ts';
import { AccountData, type DeviceData } from './account-data.ts';
import type { AccountInfo, AccountView } from '../../src/lib/core/accounts/accounts.ts';
import type { DeviceLike } from '../../src/lib/core/songs/device-likes.ts';

/**
 * Most songs whose facts are read at once for the idle facts channel. Every song's facts stay
 * kept; this only bounds one read, which loads them all into the object's memory (our own choice).
 */
const FACT_SONGS_KEPT = 500;

export class Host extends DurableObject<Env> {
	/** Only the room calls this, for /api/gpu requests it has checked are from the host. */
	async fetch(request: Request): Promise<Response> {
		return (await this.gpu()).handle(request);
	}

	/** The key and settings, for the night's room to rent with. Never sent on to a page. */
	async gpuForRoom(): Promise<HostGpu> {
		return (await this.gpu()).forRoom();
	}

	async gpuHistory(): Promise<GpuHistory> {
		return (await this.gpu()).history();
	}

	async saveGpuHistory(history: GpuHistory): Promise<void> {
		return (await this.gpu()).saveHistory(history);
	}

	/** The rented GPU desk, with the API key sealed in storage (src/gpu-key-seal.ts). */
	private async gpu(): Promise<GpuAccountDesk> {
		return new GpuAccountDesk(sealedGpuStorage(this.ctx.storage, await sealFor(this.env.GPU_KEY_SECRET)));
	}

	/** A song this account sang as a guest in another host's room (Room.songsSungAway), into its own History. */
	async recordSungAway(entry: QueueEntry, at: number, extras: SungExtras): Promise<void> {
		const library = upgradeLibrary(await readJson(this.ctx.storage, 'library'));
		await writeJson(this.ctx.storage, 'library', recordSung(library, entry, at, { ...extras, away: true }));
	}

	/** This account's own sung songs, for a guest's Sung list (ownSung). */
	async ownSung(): Promise<NightView[]> {
		const info = await this.accountInfo();
		return info ? ownSung(libraryView(upgradeLibrary(await readJson(this.ctx.storage, 'library'))).nights, info.name) : [];
	}

	async library(): Promise<Library> {
		return upgradeLibrary(await readJson(this.ctx.storage, 'library'));
	}

	async saveLibrary(library: Library): Promise<void> {
		await writeJson(this.ctx.storage, 'library', library);
	}

	async suggestions(): Promise<SuggestStored> {
		return {
			settings: (await this.ctx.storage.get<unknown>('suggest:settings')) ?? null,
			voices: await readJson(this.ctx.storage, 'suggest:voices')
		};
	}

	async saveSuggestions<K extends keyof SuggestStored>(what: K, value: SuggestStored[K]): Promise<void> {
		// Voices grow with every singer, so they are kept in pieces like the library.
		if (what === 'voices') return writeJson(this.ctx.storage, 'suggest:voices', value);
		await this.ctx.storage.put(`suggest:${what}`, value);
	}

	/** The parts the host saved for a song, or null when the quick rules apply. */
	async songParts(songId: string): Promise<SongParts | null> {
		return parseSongParts(await this.ctx.storage.get(`parts:${songId}`));
	}

	/** Saves a song's parts, or forgets them with null. */
	async saveSongParts(songId: string, parts: SongParts | null): Promise<void> {
		if (parts) await this.ctx.storage.put(`parts:${songId}`, parts);
		else await this.ctx.storage.delete(`parts:${songId}`);
	}

	/** The recording the host picked for a song (src/recordings.ts), or null to let the search pick. */
	async recording(songId: string): Promise<Recording | null> {
		return parseRecording(await this.ctx.storage.get(`recording:${songId}`));
	}

	async saveRecording(songId: string, pick: Recording): Promise<void> {
		await this.ctx.storage.put(`recording:${songId}`, pick);
	}

	/** The host's lyrics settings, such as Word timing (src/lyrics-settings.ts). */
	async lyricsSettings(): Promise<LyricsSettings> {
		return upgradeLyricsSettings(await this.ctx.storage.get('lyrics:settings'));
	}

	async saveLyricsSettings(settings: LyricsSettings): Promise<void> {
		await this.ctx.storage.put('lyrics:settings', settings);
	}

	/** The host's song parts settings: the Separation model (src/song-parts-settings.ts). */
	async songPartsSettings(): Promise<SongPartsSettings> {
		return upgradeSongPartsSettings(await this.ctx.storage.get('song-parts:settings'));
	}

	async saveSongPartsSettings(settings: SongPartsSettings): Promise<void> {
		await this.ctx.storage.put('song-parts:settings', settings);
	}

	/** A song's kept facts (src/facts.ts), from any of this host's rooms. */
	async savedFacts(songId: string): Promise<SongFacts | null> {
		return parseSongFacts(await this.ctx.storage.get(`facts:${songId}`));
	}

	async saveFacts(facts: SongFacts): Promise<void> {
		await this.ctx.storage.put(`facts:${facts.song.id}`, facts);
	}

	/** Every kept song with facts, for the idle facts channel. */
	async factLibrary(): Promise<SongFacts[]> {
		const stored = await this.ctx.storage.list({ prefix: 'facts:', limit: FACT_SONGS_KEPT });
		return [...stored.values()].map(parseSongFacts).filter((saved): saved is SongFacts => !!saved?.facts.length);
	}

	/** The screens this host added, in the order they were added. */
	async screens(): Promise<ScreenInfo[]> {
		return parseScreens(await this.ctx.storage.get('screens'));
	}

	async addScreen(screen: ScreenInfo): Promise<void> {
		await this.ctx.storage.put('screens', withScreen(await this.screens(), screen));
	}

	async renameScreen(id: string, name: string): Promise<void> {
		const screens = await this.screens();
		if (screens.some((s) => s.id === id)) await this.ctx.storage.put('screens', withScreen(screens, { id, name }));
	}

	/** Whether a screen plays the song (src/lib/core/screens/outputs.ts), kept for the host's later rooms. */
	async setScreenSound(id: string, on: boolean): Promise<void> {
		await this.ctx.storage.put('screens', withScreenSound(await this.screens(), id, on));
	}

	async forgetScreen(id: string): Promise<void> {
		await this.ctx.storage.put(
			'screens',
			(await this.screens()).filter((s) => s.id !== id)
		);
	}

	// The account (src/account-data.ts).

	accountInfo(): Promise<AccountInfo | null> {
		return new AccountData(this.ctx.storage).info();
	}

	startAccount(email: string, name: string): Promise<void> {
		return new AccountData(this.ctx.storage).start(email, name);
	}

	renameAccount(name: string): Promise<void> {
		return new AccountData(this.ctx.storage).rename(name);
	}

	addSession(id: string, device: string): Promise<void> {
		return new AccountData(this.ctx.storage).addSession(id, device);
	}

	hasSession(id: string): Promise<boolean> {
		return new AccountData(this.ctx.storage).hasSession(id);
	}

	endSession(id: string): Promise<void> {
		return new AccountData(this.ctx.storage).endSession(id);
	}

	accountView(session: string): Promise<AccountView | null> {
		return new AccountData(this.ctx.storage).view(session);
	}

	exportData(): Promise<DeviceData> {
		return new AccountData(this.ctx.storage).export();
	}

	bringIn(device: DeviceData): Promise<void> {
		return new AccountData(this.ctx.storage).bringIn(device);
	}

	likes(): Promise<DeviceLike[]> {
		return new AccountData(this.ctx.storage).likes();
	}

	like(changes: { like: DeviceLike; on: boolean }[]): Promise<DeviceLike[]> {
		return new AccountData(this.ctx.storage).like(changes);
	}

	/** Deletes the account and everything this object keeps. */
	deleteAll(): Promise<void> {
		return new AccountData(this.ctx.storage).deleteAll();
	}
}
