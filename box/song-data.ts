/**
 * What the screens read about a song beyond its stems: its melody (for the notes lane and
 * scoring), its timed lyrics and its song map (sung lines, beats, bars, for skips and count-ins),
 * plus the stem and download files themselves. Also keeps live scoring pointed at the song on
 * stage.
 *
 *   /api/songs/<song id>/melody     melody.json, made with the processor when missing
 *   /api/songs/<song id>/lyrics     lyrics.json from song prep
 *   /api/songs/<song id>/songmap    songmap.json, or sung lines from the melody
 *   /api/stems/<sha256>/<model>/<file>.wav
 *   /api/downloads/<video id>.m4a   the original, played as it is when vocal removal is off
 */
import { join } from 'node:path';
import { demoLyrics, isDemoSong } from '../src/lib/core/stage/demo-stage.ts';
import { demoMelody } from '../src/lib/core/singing/demo-melody.ts';
import type { LiveScoring } from '../src/lib/core/singing/live-score.ts';
import { parseTimedLyrics } from '../src/lib/core/lyrics/lyrics.ts';
import { parseMelody, type Melody } from '../src/lib/core/singing/melody.ts';
import { melodyDifficulty } from '../src/lib/core/party/fair-score.ts';
import type { PrepSettings } from '../src/lib/core/prep/prep.ts';
import { songSecondsAt } from '../src/lib/core/room/queue.ts';
import { withPlan } from '../src/lib/core/room/room.ts';
import type { Song } from '../src/lib/core/songs/songs.ts';
import { linesFromLyrics, linesFromNotes, parseSongMap, plainMap, songMapOf, type SongMap } from '../src/lib/core/playback/trim.ts';
import { readBeats } from './beats.ts';
import { errorText, type Handler } from './config.ts';
import type { LiveRoom } from './live-room.ts';
import { ProcessorMelody } from './melody.ts';
import { packageDirFor } from './song-packages.ts';

const SONG_ID = '([A-Za-z0-9:._%-]{1,200})';
const SONG_MELODY = new RegExp(`^/api/songs/${SONG_ID}/melody$`);
const SONG_LYRICS = new RegExp(`^/api/songs/${SONG_ID}/lyrics$`);
const SONG_MAP = new RegExp(`^/api/songs/${SONG_ID}/songmap$`);
const STEM_PATH = /^\/api\/stems\/([0-9a-f]{64})\/([A-Za-z0-9._-]{1,64})\/([A-Za-z0-9_-]{1,64}\.wav)$/;
/** Downloaded originals, played as they are when vocal removal is off. */
export const DOWNLOAD_PATH = /^\/api\/downloads\/([A-Za-z0-9_-]{11}\.m4a)$/;

export interface SongDataOptions {
	dataDir: string;
	stemsDir: string;
	downloadsDir: string;
	processorBin: string;
	prepSettings: () => PrepSettings;
	scoring: LiveScoring;
}

export class SongData {
	/** Melodies already read, by song id (null: the song has none yet). */
	private readonly melodies = new Map<string, Promise<Melody | null>>();
	/** Song maps already read, by song id; the room rules look them up without waiting. */
	private readonly songMaps = new Map<string, SongMap | null>();
	private readonly loadingMaps = new Set<string>();

	constructor(
		private readonly live: LiveRoom,
		private readonly options: SongDataOptions
	) {}

	/** For the room rules: a song's map if it has been read, without waiting. */
	readonly songMap = (id: string): SongMap | null => this.songMaps.get(id) ?? null;
	/** How hard each song's melody looks (party/fair-score.ts), once its melody has been read. */
	private readonly difficulties = new Map<string, number | null>();
	readonly difficulty = (id: string): number | null => this.difficulties.get(id) ?? null;

	/** A prepared song's melody.json as it is, never running the processor (box/suggestions.ts). */
	async storedMelody(song: Song): Promise<Melody | null> {
		if (isDemoSong(song.id)) return demoMelody(song.id, song.duration);
		const dir = await packageDirFor(this.options.dataDir, this.options.stemsDir, song.id);
		const file = dir ? Bun.file(join(dir, 'melody.json')) : null;
		return file && (await file.exists()) ? parseMelody(await file.json()) : null;
	}

	/**
	 * A song's melody: from its prepared package (making melody.json with the processor if it is
	 * missing), or an invented one for the invented demo songs. Null until the song is prepared.
	 */
	melodyFor(song: Song): Promise<Melody | null> {
		let found = this.melodies.get(song.id);
		if (!found) {
			const { dataDir, stemsDir, processorBin, prepSettings } = this.options;
			found = (async () => {
				const dir = await packageDirFor(dataDir, stemsDir, song.id);
				if (dir) {
					const file = Bun.file(join(dir, 'melody.json'));
					if (await file.exists()) return parseMelody(await file.json());
					if (processorBin && prepSettings().melody) return new ProcessorMelody(processorBin).melodyFor(dir);
				}
				if (/^demo-\d+$/.test(song.id)) return demoMelody(song.id, song.duration);
				return null;
			})().catch((error) => {
				console.error(`No melody for ${song.id}: ${errorText(error)}`);
				return null;
			});
			this.melodies.set(song.id, found);
			// A song prepared later is looked up again.
			found.then((melody) => {
				if (melody) this.difficulties.set(song.id, melodyDifficulty(melody));
				else setTimeout(() => this.melodies.delete(song.id), 30_000);
			});
		}
		return found;
	}

	/**
	 * A song's map: songmap.json in its package if one was written by hand, else its sung lines (from
	 * the timed lyrics, else the melody) joined with its beats and bar starts from beats.json (made by
	 * the SongMapper during song prep, box/beats.ts). Without beats, skips use plain fades.
	 */
	async loadSongMap(song: Song): Promise<SongMap | null> {
		const dir = await packageDirFor(this.options.dataDir, this.options.stemsDir, song.id);
		if (dir) {
			const file = Bun.file(join(dir, 'songmap.json'));
			if (await file.exists()) {
				const map = parseSongMap(await file.json());
				if (map) return map;
			}
			const lines = await this.sungLines(song, dir);
			// song.duration is the recording's own length once its stems exist (withRecordingLength).
			if (lines) return songMapOf(song.duration, lines, await readBeats(dir));
		}
		const melody = await this.melodyFor(song);
		if (melody) return plainMap(song.duration, linesFromNotes(melody.notes));
		// The invented demo songs have invented lyrics, so skips can be tried before any song is prepared.
		return isDemoSong(song.id) ? plainMap(song.duration, linesFromLyrics(demoLyrics(song.id, song.duration).lines)) : null;
	}

	/**
	 * Sung lines for a prepared song: from the timed lyrics when there are any (the words say exactly
	 * when singing starts and stops), else from the melody's notes. Null when it has neither yet.
	 */
	private async sungLines(song: Song, dir: string) {
		const lyricsFile = Bun.file(join(dir, 'lyrics.json'));
		if (await lyricsFile.exists()) {
			try {
				const lines = linesFromLyrics(parseTimedLyrics(await lyricsFile.json()).lines);
				if (lines.length) return lines;
			} catch (error) {
				console.error(`Bad lyrics for ${song.id}: ${errorText(error)}`);
			}
		}
		const melody = await this.melodyFor(song);
		return melody ? linesFromNotes(melody.notes) : null;
	}

	/** Songs whose map was read again after their prep finished (beats and lyrics may be new). */
	private readonly mapsAfterPrep = new Set<string>();

	/** Forgets a song's map once its prep is done, so the next read picks up its beats and lyrics. */
	refreshPreparedMaps(songs: readonly { songId: string; step: string }[]) {
		for (const { songId, step } of songs) {
			if (step !== 'ready' || this.mapsAfterPrep.has(songId)) continue;
			this.mapsAfterPrep.add(songId);
			this.songMaps.delete(songId);
		}
		this.followSongMaps();
	}

	/** Reads the maps of the song on stage and the next few, and plans the song on stage once its map arrives. */
	followSongMaps() {
		const room = this.live.room;
		const songs = [room.nowPlaying, ...room.queue.slice(0, 3)].filter((entry) => !!entry).map((entry) => entry!.song);
		for (const song of songs) {
			if (this.songMaps.get(song.id) || this.loadingMaps.has(song.id)) continue;
			this.loadingMaps.add(song.id);
			this.loadSongMap(song)
				.catch((error) => {
					console.error(`No song map for ${song.id}: ${errorText(error)}`);
					return null;
				})
				.then((map) => {
					this.loadingMaps.delete(song.id);
					this.songMaps.set(song.id, map);
					// A song that started before its map was read gets its plan, if it has not begun yet.
					const now = this.live.room;
					const playback = now.playback;
					if (map && now.nowPlaying?.song.id === song.id && playback && !playback.plan && songSecondsAt(now, Date.now()) <= 0) {
						this.live.set(withPlan(now, { songMap: this.songMap }));
					}
				});
		}
	}

	/** Points live scoring at the song now on stage, once its melody is read. */
	async followSong() {
		const { scoring } = this.options;
		const entry = this.live.room.nowPlaying;
		// With the tune finder off (Admin, Pitch and scoring) no melody is read or made.
		if (!entry || !this.live.room.scoring.tune) return scoring.setSong(null, null);
		if (scoring.entryId === entry.id) return;
		const melody = await this.melodyFor(entry.song);
		if (this.live.room.nowPlaying?.id === entry.id) scoring.setSong(entry.id, melody);
	}

	/** A song in tonight's room (on stage, queued or sung), by id. */
	private songInRoom(id: string): Song | undefined {
		const room = this.live.room;
		return [room.nowPlaying, ...room.queue, ...room.history].find((entry) => entry?.song.id === id)?.song;
	}

	readonly handle: Handler = async (_request, url) => {
		const { pathname } = url;
		const download = DOWNLOAD_PATH.exec(pathname);
		if (download) return fileOr404(join(this.options.downloadsDir, download[1]));

		const stem = STEM_PATH.exec(pathname);
		if (stem) return fileOr404(join(this.options.stemsDir, stem[1], stem[2], stem[3]));

		const melodyPath = SONG_MELODY.exec(pathname);
		if (melodyPath) {
			const song = this.songInRoom(decodeURIComponent(melodyPath[1]));
			if (!this.live.room.scoring.tune) return new Response('Finding the tune is turned off', { status: 404 });
			const melody = song ? await this.melodyFor(song) : null;
			return melody ? Response.json(melody) : new Response('Not prepared yet', { status: 404 });
		}

		const lyricsPath = SONG_LYRICS.exec(pathname);
		if (lyricsPath) {
			const id = decodeURIComponent(lyricsPath[1]);
			const dir = this.songInRoom(id) ? await packageDirFor(this.options.dataDir, this.options.stemsDir, id) : null;
			const file = dir ? Bun.file(join(dir, 'lyrics.json')) : null;
			if (!file || !(await file.exists())) return new Response('Not prepared yet', { status: 404 });
			try {
				return Response.json(parseTimedLyrics(await file.json()));
			} catch (error) {
				console.error(`Bad lyrics for ${id}: ${errorText(error)}`);
				return new Response('Lyrics file is damaged', { status: 500 });
			}
		}

		const mapPath = SONG_MAP.exec(pathname);
		if (mapPath) {
			const id = decodeURIComponent(mapPath[1]);
			const song = this.songInRoom(id);
			const map = song ? (this.songMaps.get(id) ?? (await this.loadSongMap(song))) : null;
			if (song && map) this.songMaps.set(id, map);
			return map ? Response.json(map) : new Response('Not prepared yet', { status: 404 });
		}
		return null;
	};
}

async function fileOr404(path: string): Promise<Response> {
	const file = Bun.file(path);
	return (await file.exists()) ? new Response(file) : new Response('Not found', { status: 404 });
}
