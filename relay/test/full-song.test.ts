import { describe, expect, it } from 'vitest';
import type { SongVideoFinder, VideoEmbedCheck } from '../../src/lib/core/ports.ts';
import { NO_VIDEO_RETRY_MS } from '../../src/lib/core/songs/full-song.ts';
import { DEMO_SONGS } from '../../src/lib/core/songs/songs.ts';
import { FULL_SONG_LOOKUPS_PER_MINUTE, PrepVideoFinder, RoomFullSongs, SearchVideoFinder } from '../src/full-song.ts';
import { MachineSearch } from '../src/youtube-search.ts';
import type { WorkerApi } from '../src/machine-link.ts';

const [song] = DEMO_SONGS;

function memory() {
	const kept = new Map<string, unknown>();
	return {
		kept,
		get: async <T>(key: string) => kept.get(key) as T | undefined,
		put: async (key: string, value: unknown) => void kept.set(key, value),
		delete: async (key: string) => kept.delete(key)
	} as unknown as Pick<DurableObjectStorage, 'get' | 'put' | 'delete'> & { kept: Map<string, unknown> };
}

const allOk: VideoEmbedCheck = { check: async () => 'ok' };

function counted(answer: string[]): SongVideoFinder & { asked: number } {
	const f = { id: 'test', asked: 0, find: async () => (f.asked++, answer) };
	return f;
}

const ask = (rooms: RoomFullSongs, body: unknown, method = 'POST') =>
	rooms.handle(new Request('https://songbird.example/api/full-song', { method, body: method === 'POST' ? JSON.stringify(body) : undefined }));

describe('full songs in the room', () => {
	it('answers the video for a song and keeps it, so the next visit asks no one', async () => {
		const finder = counted(['aaaaaaaaaaa']);
		const rooms = new RoomFullSongs({ storage: memory(), finders: [finder], embed: allOk });
		const first = await ask(rooms, { song });
		expect(first.status).toBe(200);
		expect(await first.json()).toEqual({ video: 'aaaaaaaaaaa' });
		expect(await (await ask(rooms, { song })).json()).toEqual({ video: 'aaaaaaaaaaa' });
		expect(finder.asked).toBe(1);
	});

	it('looks again for a song with no video once a while has passed', async () => {
		let now = 0;
		const finder = counted([]);
		const rooms = new RoomFullSongs({ storage: memory(), finders: [finder], embed: allOk, now: () => now });
		expect(await (await ask(rooms, { song })).json()).toEqual({ video: null });
		await ask(rooms, { song });
		expect(finder.asked).toBe(1);
		now = NO_VIDEO_RETRY_MS;
		await ask(rooms, { song });
		expect(finder.asked).toBe(2);
	});

	it('asks once when two screens open the same song together', async () => {
		const finder = counted(['aaaaaaaaaaa']);
		const rooms = new RoomFullSongs({ storage: memory(), finders: [finder], embed: allOk });
		await Promise.all([ask(rooms, { song }), ask(rooms, { song })]);
		expect(finder.asked).toBe(1);
	});

	it('looks up a few new songs a minute for the room, keeps nothing past that, and answers kept songs all the same', async () => {
		let now = 0;
		const finder = counted(['aaaaaaaaaaa']);
		const storage = memory();
		const rooms = new RoomFullSongs({ storage, finders: [finder], embed: allOk, now: () => now });
		const songs = Array.from({ length: FULL_SONG_LOOKUPS_PER_MINUTE + 1 }, (_, n) => ({ ...song, id: `deezer:${n}` }));
		const answers = [];
		for (const each of songs) answers.push((await ask(rooms, { song: each })).status);
		expect(answers.filter((status) => status === 200)).toHaveLength(FULL_SONG_LOOKUPS_PER_MINUTE);
		expect(answers.at(-1)).toBe(429);
		expect(storage.kept.size).toBe(FULL_SONG_LOOKUPS_PER_MINUTE);
		expect((await ask(rooms, { song: songs[0] })).status).toBe(200);
		now = 60_000;
		expect((await ask(rooms, { song: songs.at(-1) })).status).toBe(200);
	});

	it('turns away anything but a song sent with POST', async () => {
		const rooms = new RoomFullSongs({ storage: memory(), finders: [], embed: allOk });
		expect((await ask(rooms, { song: { id: 'x' } })).status).toBe(400);
		expect((await ask(rooms, null, 'GET')).status).toBe(405);
	});
});

describe('finders', () => {
	it("uses song prep's match only when it is a YouTube id", async () => {
		expect(await new PrepVideoFinder(async () => 'aaaaaaaaaaa').find(song)).toEqual(['aaaaaaaaaaa']);
		expect(await new PrepVideoFinder(async () => undefined).find(song)).toEqual([]);
		expect(await new PrepVideoFinder(async () => '../files').find(song)).toEqual([]);
	});

	it('searches YouTube for the music video and ranks what it finds; a machine only when one is already running', async () => {
		await expect(new SearchVideoFinder(new MachineSearch(async () => null)).find(song)).rejects.toThrow('no rented machine');
		// A finder that cannot search is skipped, so the song has no video and nothing breaks.
		const none = new RoomFullSongs({ storage: memory(), finders: [new SearchVideoFinder(new MachineSearch(async () => null))], embed: allOk });
		expect(await none.video(song)).toBeNull();
		const searched: unknown[] = [];
		const worker = {
			search: async (title: string, artist: string, video?: boolean) => {
				searched.push({ title, artist, video });
				return {
					found: [
						{ id: 'topicAAAAAA', title: song.title, channel: `${song.artist} - Topic`, duration: song.duration },
						{ id: 'videoBBBBBB', title: `${song.artist} - ${song.title} (Official Video)`, channel: song.artist, duration: song.duration + 5 },
						{ id: 'otherCCCCCC', title: 'Something else', channel: 'Nobody', duration: 30 }
					]
				};
			}
		} as unknown as WorkerApi;
		expect(await new SearchVideoFinder(new MachineSearch(async () => worker)).find(song)).toEqual(['videoBBBBBB', 'topicAAAAAA']);
		expect(searched).toEqual([{ title: song.title, artist: song.artist, video: true }]);
	});
});
