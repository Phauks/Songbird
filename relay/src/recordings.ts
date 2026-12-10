/**
 * Change recording from the host screen (src/lib/core/prep/recording.ts, mockup
 * https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-recording):
 *
 *   POST /api/prep/recording/choices {song}   host only: {inUse, others}, the upload in use and
 *                                             what else the search found, best first
 *   POST /api/prep/recording {songId, video, song?}   host only: use that upload for the song
 *
 * A song in the room is prepared again at once. A song opened from its song page that the room
 * has not prepared only keeps the pick, which its next preparation uses.
 *
 * The pick is kept in the host's own object by song id (src/host.ts), like the parts saved for a
 * song, so later rooms prepare the song from it straight away (Trevor, 2026-12-05: "Build it, keep
 * the pick per song"). A pasted link is looked up with YouTube's oEmbed for its title and channel
 * (no key; 404 when the video does not exist, https://oembed.com section 2.3.4).
 */
import {
	MAX_OTHER_UPLOADS,
	parseChoicesRequest,
	parseRecordingRequest,
	pastedRecording,
	RECORDING_CHOICES_PATH,
	RECORDING_PATH,
	recordingFromSource,
	type Recording,
	type RecordingChoices
} from '../../src/lib/core/prep/recording.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { APP_VERSION } from '../../src/lib/core/updates/version.ts';
import type { WorkerApi } from './machine-link.ts';
import type { RoomPrep } from './prep.ts';
import type { SongVideoFinder } from '../../src/lib/core/ports.ts';

const USER_AGENT = `Songbird/${APP_VERSION} ( https://github.com/Phauks/Songbird )`;

export interface RecordingOptions {
	prep: () => Promise<RoomPrep>;
	/** A song in the room's queue or on stage, by id. */
	song: (songId: string) => Promise<Song | null>;
	/** The machine already running for songs, or null; never rents one. */
	worker: () => Promise<WorkerApi | null>;
	/** Keeps the host's pick for the song in the host's own object. */
	save: (songId: string, pick: Recording) => Promise<void>;
	/** The pick the host kept for a song, or null. */
	saved: (songId: string) => Promise<Recording | null>;
	/** After a pick: the room clears the song's problems and follows prep again. */
	changed: (song: Song) => Promise<void>;
	/**
	 * Uploads found with no YouTube search, for when no machine is running: the videos MusicBrainz
	 * links to the song's ISRC (open data, no key; src/full-song.ts).
	 */
	linked?: SongVideoFinder;
	/** YouTube's oEmbed answer for a video: its status and JSON (tests swap it). */
	oembed?: (video: string) => Promise<{ status: number; body: unknown }>;
	log?: (message: string) => void;
}

export async function youtubeOembed(video: string): Promise<{ status: number; body: unknown }> {
	const watch = `https://www.youtube.com/watch?v=${video}`;
	const response = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
		headers: { 'user-agent': USER_AGENT },
		signal: AbortSignal.timeout(5000)
	});
	return { status: response.status, body: response.ok ? await response.json().catch(() => null) : null };
}

/** The uploads a finder names for a song, as recordings named by YouTube's oEmbed; missing videos are left out. */
export async function linkedRecordings(song: Song, finder: SongVideoFinder, oembed: (video: string) => Promise<{ status: number; body: unknown }>): Promise<Recording[]> {
	const ids = (await finder.find(song).catch(() => [] as string[])).slice(0, MAX_OTHER_UPLOADS);
	const found = await Promise.all(
		ids.map(async (id) => {
			const answer = await oembed(id).catch(() => null);
			return answer?.status === 200 ? pastedRecording(id, answer.body, song) : null;
		})
	);
	return found.filter((recording): recording is Recording => !!recording);
}

/** Answers one Change recording request the room has already checked is from the host. */
export async function handleRecording(request: Request, url: URL, o: RecordingOptions): Promise<Response> {
	const headers = { 'cache-control': 'no-store' };
	if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers });
	const prep = await o.prep();
	const body = await request.json().catch(() => null);
	if (url.pathname === RECORDING_CHOICES_PATH) {
		const asked = parseChoicesRequest(body);
		if (!asked) return new Response('Send the song as JSON.', { status: 400, headers });
		const song = (await o.song(asked.id)) ?? asked;
		const status = prep.status(song.id);
		const inUse = recordingFromSource(status?.source, status?.seconds) ?? (await o.saved(song.id).catch(() => null));
		const worker = await o.worker().catch(() => null);
		let others = await prep.otherRecordings(song, worker).catch((error) => {
			o.log?.(`No other uploads for "${song.title}": ${String(error).slice(0, 200)}`);
			return [];
		});
		// The relay searches YouTube itself, then the running machine does (no YouTube key, Trevor
		// 2026-12-05; src/youtube-search.ts). When neither answered, MusicBrainz's links for the
		// song stand in.
		const searched = prep.searched(song.id);
		if (!searched && o.linked) others = await linkedRecordings(song, o.linked, o.oembed ?? youtubeOembed);
		return Response.json({ inUse, others: others.filter((upload) => upload.ref !== inUse?.ref), searched } satisfies RecordingChoices, { headers });
	}
	if (url.pathname !== RECORDING_PATH) return Response.json({ error: 'not-found' }, { status: 404, headers });
	const ask = parseRecordingRequest(body);
	if (!ask) return new Response('Send a song id and a YouTube video id.', { status: 400, headers });
	const song = (await o.song(ask.songId)) ?? ask.song;
	if (!song) return new Response('That song is not in the room.', { status: 404, headers });
	const status = prep.status(song.id);
	const current = status?.source?.ref ?? (await o.saved(song.id).catch(() => null))?.ref;
	if (current === ask.video) return Response.json({ ok: true }, { headers });
	let pick = prep.keptRecordings(song.id).find((recording) => recording.ref === ask.video);
	if (!pick) {
		const answer = await (o.oembed ?? youtubeOembed)(ask.video).catch(() => ({ status: 0, body: null }));
		if (answer.status === 404 || answer.status === 400) return Response.json({ error: 'missing' }, { status: 404, headers });
		pick = pastedRecording(ask.video, answer.body, song);
	}
	// A song this room has prepared or is preparing starts over; any other only keeps the pick.
	if (status) prep.useRecording(song, pick);
	await o.save(song.id, pick);
	await o.changed(song);
	o.log?.(`"${song.title}" ${status ? 'is prepared again' : 'will be prepared'} from ${pick.ref}`);
	return Response.json({ ok: true }, { headers });
}
