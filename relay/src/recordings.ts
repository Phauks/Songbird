/**
 * Change recording from the host screen (src/lib/core/prep/recording.ts, mockup
 * https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-recording):
 *
 *   GET  /api/prep/recording?songId=   host only: {others}, what else the search found, best first
 *   POST /api/prep/recording {songId, video}   host only: prepare the song again from that upload
 *
 * The pick is kept in the host's own object by song id (src/host.ts), like the parts saved for a
 * song, so later rooms prepare the song from it straight away (Trevor, 2026-12-05: "Build it, keep
 * the pick per song"). A pasted link is looked up with YouTube's oEmbed for its title and channel
 * (no key; 404 when the video does not exist, https://oembed.com section 2.3.4).
 */
import { parseRecordingRequest, pastedRecording, RECORDING_PATH, type Recording, type RecordingChoices } from '../../src/lib/core/prep/recording.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { APP_VERSION } from '../../src/lib/core/updates/version.ts';
import type { WorkerApi } from './machine-link.ts';
import type { RoomPrep } from './prep.ts';

const USER_AGENT = `Songbird/${APP_VERSION} ( https://github.com/Phauks/Songbird )`;

export interface RecordingOptions {
	prep: () => Promise<RoomPrep>;
	/** A song in the room's queue or on stage, by id. */
	song: (songId: string) => Promise<Song | null>;
	/** The machine already running for songs, or null; never rents one. */
	worker: () => Promise<WorkerApi | null>;
	/** Keeps the host's pick for the song in the host's own object. */
	save: (songId: string, pick: Recording) => Promise<void>;
	/** After a pick: the room clears the song's problems and follows prep again. */
	changed: (song: Song) => Promise<void>;
	/** YouTube's oEmbed answer for a video: its status and JSON (tests swap it). */
	oembed?: (video: string) => Promise<{ status: number; body: unknown }>;
	log?: (message: string) => void;
}

async function youtubeOembed(video: string): Promise<{ status: number; body: unknown }> {
	const watch = `https://www.youtube.com/watch?v=${video}`;
	const response = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, {
		headers: { 'user-agent': USER_AGENT },
		signal: AbortSignal.timeout(5000)
	});
	return { status: response.status, body: response.ok ? await response.json().catch(() => null) : null };
}

/** Answers one Change recording request the room has already checked is from the host. */
export async function handleRecording(request: Request, url: URL, o: RecordingOptions): Promise<Response> {
	const headers = { 'cache-control': 'no-store' };
	if (url.pathname !== RECORDING_PATH) return Response.json({ error: 'not-found' }, { status: 404 });
	const prep = await o.prep();
	if (request.method === 'GET') {
		const song = await o.song(url.searchParams.get('songId') ?? '');
		if (!song) return new Response('That song is not in the room.', { status: 404, headers });
		const worker = await o.worker().catch(() => null);
		const others = await prep.otherRecordings(song, worker).catch((error) => {
			o.log?.(`No other uploads for "${song.title}": ${String(error).slice(0, 200)}`);
			return [];
		});
		return Response.json({ others } satisfies RecordingChoices, { headers });
	}
	if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers });
	const ask = parseRecordingRequest(await request.json().catch(() => null));
	if (!ask) return new Response('Send a song id and a YouTube video id.', { status: 400, headers });
	const song = await o.song(ask.songId);
	if (!song) return new Response('That song is not in the room.', { status: 404, headers });
	if (prep.status(song.id)?.source?.ref === ask.video) return Response.json({ ok: true }, { headers });
	let pick = (await prep.otherRecordings(song, null)).find((recording) => recording.ref === ask.video);
	if (!pick) {
		const answer = await (o.oembed ?? youtubeOembed)(ask.video).catch(() => ({ status: 0, body: null }));
		if (answer.status === 404 || answer.status === 400) return Response.json({ error: 'missing' }, { status: 404, headers });
		pick = pastedRecording(ask.video, answer.body, song);
	}
	prep.useRecording(song, pick);
	await o.save(song.id, pick);
	await o.changed(song);
	o.log?.(`"${song.title}" is prepared again from ${pick.ref}`);
	return Response.json({ ok: true }, { headers });
}
