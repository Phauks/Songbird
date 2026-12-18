/**
 * One Songbird room for one night, named by its code: the room itself runs here (Trevor,
 * 2026-12-04: "Yes, browser only", plan https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r).
 * Every screen (host, stage, phones) keeps one socket to it, and the rules are the shared ones in
 * src/lib/core: `admit` decides who a socket is, `handleSocketText` handles each room message and
 * `applyLibraryMessage` each favorite or history message. This file only stores the room, sends
 * what the rules return and ends the room after the night.
 *
 * Sockets use the WebSocket Hibernation API, so the object is not billed while it waits between
 * messages (https://developers.cloudflare.com/durable-objects/best-practices/websockets/). Each
 * socket's tags say what it is: `screen` for every one, then `stage`, `admin` or `guest`. What it
 * keeps across hibernation is the room in storage and each socket's peer in its attachment.
 *
 * Liked songs, history and the recap belong to the host, not the room: they live in the host's
 * own object (src/host.ts), read through src/room-library.ts.
 *
 * Song suggestions (src/suggestions.ts) also run here; their settings and singers' voices are
 * kept in the host's object too.
 *
 * The host can close the room early (`closeRoom`), which ends it as the alarm does.
 *
 * The screens' sockets, the guest count and the host's list of phones are in src/room-screens.ts,
 * and the room's problems and the host's alerts in src/room-problems.ts.
 *
 * Song prep runs here too (plan step 4): the room rents tonight's GPU machine with the host's key
 * (src/machines.ts), the machine connects out to the room at /_relay/machine/<CODE> with the
 * one-off token it was rented with (src/machine-link.ts), songs are prepared on it (src/prep.ts)
 * and their files are kept in the room's own storage for the night (src/song-files.ts). Its socket
 * is tagged `machine` and `m:<machine id>`, never `screen`.
 *
 * What the screens read about a song beyond its stems (lyrics, melody, song map, loudness lines,
 * romanized lyrics, duet and group parts) is answered from those files at /api/songs/<id>/...
 * (src/song-data.ts, src/room-songs.ts). The same files feed the room rules: the song map plans skips and trims,
 * the melody scores the singers live, and the host's saved parts say who is scored on which lines.
 *
 * Screens that show the Soundstage by themselves (a TV's browser, a game console) are added by the
 * code they show, at /api/screens (src/screens.ts). Each gets a screen key that opens only the
 * Soundstage, and its Soundstage socket is tagged `scr:<screen id>` too.
 */
import { linkedRecording } from './youtube-link.ts';
import { linkedVideo } from '../../src/lib/core/songs/youtube-link.ts';
import { DurableObject } from 'cloudflare:workers';
import { admit, handleSocketText, type Peer } from '../../src/lib/core/room/hub.ts';
import { parseClientMessage, type ClientMessage, type ServerMessage } from '../../src/lib/core/room/protocol.ts';
import type { SongParts } from '../../src/lib/core/lyrics/parts.ts';
import { emptyRoom, singersOf, upgradeRoom, type QueueEntry, type RoomState } from '../../src/lib/core/room/queue.ts';
import { hashSecret, relayJoinUrl, RELAY_ROOM_TTL_MS, roomExpired, sameHash } from '../../src/lib/core/joining/relay.ts';
import { fairInputFor } from '../../src/lib/core/party/fair-input.ts';
import { rouletteSongs } from '../../src/lib/core/party/roulette-pool.ts';
import { applyLibraryMessage, AUTO_RECAP_MS, emptyLibrary, parseLibraryMessage, recordChange, songsThatLeftStage, updateRecap, type SungExtras } from '../../src/lib/core/songs/library.ts';
import { signedIn } from './sign-in.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { parseSuggestMessage } from '../../src/lib/core/suggest/messages.ts';
import { parseSoundReport, reportAllowed } from '../../src/lib/core/sound/sound-report.ts';
import { FRAME_REPORTS_PER_MINUTE, parseFrameReport } from '../../src/lib/core/stage/frame-health.ts';
import { finalScore, LiveScoring } from '../../src/lib/core/singing/live-score.ts';
import { isGpuProblem } from '../../src/lib/core/prep/rented-gpu.ts';
import { applyPrepToPlayback, slowSongOnStage, songsToPrepare, withRecordingLengths } from '../../src/lib/core/prep/prep.ts';
import { withPlan } from '../../src/lib/core/room/room.ts';
import { afterSong, songEndsAt } from '../../src/lib/core/room/song-end.ts';
import { songSecondsAt } from '../../src/lib/core/room/queue.ts';
import { gpuProviders } from './gpu-providers.ts';
import { MachineFactPicker, RoomFacts, type FactShelf } from './facts.ts';
import { MusicBrainzVideoFinder, PrepVideoFinder, RoomFullSongs, SearchVideoFinder, YouTubeEmbedCheck } from './full-song.ts';
import { handleHelp, isHelpPath } from './help.ts';
import { handleLyricsSettings, LYRICS_SETTINGS_PATH } from './lyrics-settings.ts';
import { DEFAULT_WORD_TIMING, upgradeLyricsSettings, type WordTiming } from '../../src/lib/core/lyrics/word-timing.ts';
import { handleSongPartsSettings, SONG_PARTS_SETTINGS_PATH } from './song-parts-settings.ts';
import { DEFAULT_SEPARATION_MODEL, upgradeSongPartsSettings, type SeparationModel } from '../../src/lib/core/prep/separation-model.ts';
import { MachineLink } from './machine-link.ts';
import { RoomLog } from './room-log.ts';
import { RoomMachines, roomMachineLabel } from './machines.ts';
import { MAX_REPORT_BYTES } from '../../src/lib/core/prep/machine-report.ts';
import { runAlarmSteps } from './alarm-steps.ts';
import { alarmFinished, alarmStarted, emptyAlarmPace, hourUsedUp, pacedAlarmAt, type AlarmPace } from '../../src/lib/core/room/alarm-pace.ts';
import { textUpTo } from './body.ts';
import { RoomPrep, songFolders } from './prep.ts';
import { handleRecording } from './recordings.ts';
import { loggedSearch, MachineSearch, YouTubeSearch } from './youtube-search.ts';
import { searchInOrder } from '../../src/lib/core/prep/youtube-search.ts';
import { RECORDING_CHOICES_PATH, RECORDING_PATH } from '../../src/lib/core/prep/recording.ts';
import { RoomSongData, SONG_DATA_PATH, songInRoom } from './song-data.ts';
import { lyricsEntries } from './song-lyrics.ts';
import { RoomLibrary, type LibraryShelf } from './room-library.ts';
import { RoomProblems } from './room-problems.ts';
import { RoomScreens, type OutputStart } from './room-screens.ts';
import { RoomScreenKeys, SCREENS_PATH } from './screens.ts';
import { parseSoundChoices, playsSound, withSoundChoice } from '../../src/lib/core/screens/outputs.ts';
import { screenNameFrom } from '../../src/lib/core/screens/screens.ts';
import { RoomSongs, type PartsShelf } from './room-songs.ts';
import { isDemoSong } from '../../src/lib/core/stage/demo-stage.ts';
import { SongFiles, storedPathFor } from './song-files.ts';
import { catalog } from './catalog.ts';
import type { Env } from './index.ts';
import { Suggestions, type SuggestStored } from './suggestions.ts';
import { WORKER_PROFILE } from '../../src/lib/core/prep/worker-profile.ts';
import { RULE_PICKER } from '../../src/lib/core/songs/fact-stories.ts';

/** What a rented machine's socket keeps: which machine it is. */
interface MachineAttachment {
	machine: string;
}

/** How often the room wakes while a machine is up or songs are being prepared. */
const MACHINE_TICK_MS = 30_000;
/**
 * How often while machines race to be ready. At 30 s, with each wake's own work on top, a starting
 * machine was looked at only every 45 to 75 s: on 2026-12-12 a worker whose checks ended 12 s after
 * it started had them read 76 s later, and a machine that missed its 90 s hello was dropped at
 * 136 s (Trevor's GPU console). Our own choice: 10 s, so the first ready machine is kept within
 * about 10 s and deadlines are applied close to their time.
 */
const STARTING_TICK_MS = 10_000;

export class Room extends DurableObject<Env> {
	/** The room, read from storage once per wake. */
	private room: RoomState | null = null;
	/** The screens' sockets (src/room-screens.ts). */
	private readonly screens = new RoomScreens(this.ctx);
	/** How often the alarm has run, read from storage once per wake (src/lib/core/room/alarm-pace.ts). */
	private pace: AlarmPace | null = null;
	/** The hour whose used-up runs the log has already noted. */
	private pacedHour: number | null = null;
	/**
	 * Scoring of the song on stage. It lives in memory: the object stays awake while phones send
	 * pitch readings, and a song's score starts over if it ever sleeps in the middle of one.
	 */
	private readonly scoring = new LiveScoring();
	/** Song suggestions, made once per wake from what the host's object keeps. */
	private suggesting: Promise<Suggestions> | null = null;
	/** Each rented machine's end of its socket, by machine id (made when first used in a wake). */
	private readonly links = new Map<string, MachineLink>();
	/** When each socket's last sound reports were kept (core/sound/sound-report.ts reportAllowed). */
	private readonly soundReports = new WeakMap<WebSocket, number[]>();
	private readonly frameReports = new WeakMap<WebSocket, number[]>();
	private machinesNow: RoomMachines | null = null;
	/** Song prep, read from storage once per wake; `prepNow` once it is read. */
	private preparing: Promise<RoomPrep> | null = null;
	private prepNow: RoomPrep | null = null;
	private filesNow: SongFiles | null = null;
	/** The host's Word timing choice, read from the host's object with song prep and kept as it changes. */
	private wordTiming: WordTiming = DEFAULT_WORD_TIMING;
	/** The host's Separation model, read from the host's object with song prep and kept as it changes. */
	private separationModel: SeparationModel = DEFAULT_SEPARATION_MODEL;
	/** The stored folder of a prepared song's stems and data files, or null before it is prepared. */
	private readonly stemFolder = (songId: string): string | null => {
		const status = this.prepNow?.status(songId);
		return (status && songFolders(status).find((folder) => folder.startsWith('stems/'))) ?? null;
	};
	/** What followSong last pointed live scoring at, so a message that changes none of it costs nothing. */
	private followed: { key: string; saved: SongParts | null } | null = null;
	/** Song files as the screens and rules read them (src/song-data.ts). */
	private readonly songData = new RoomSongData({
		folder: (songId) => this.stemFolder(songId),
		has: (path) => this.files().has(path),
		text: (path) => this.files().text(path),
		revision: () => this.files().revision,
		wordTiming: () => this.wordTiming
	});
	/** Song data requests and the host's saved parts (src/room-songs.ts). */
	private readonly songs = new RoomSongs({
		data: this.songData,
		lyrics: lyricsEntries,
		host: async () => (await this.host()) as unknown as PartsShelf,
		onPartsChanged: async (next) => {
			await this.save(next);
			this.screens.announce(next);
			await this.followSong(next);
		}
	});
	/** Live scores go out at most four times a second while someone sings. */
	private scoreTimer: ReturnType<typeof setTimeout> | null = null;
	/** Song facts (src/facts.ts), made once per wake. */
	private factsNow: RoomFacts | null = null;
	private fullSongsNow: RoomFullSongs | null = null;
	/** The room's problems (src/room-problems.ts). */
	private readonly problems = new RoomProblems({ storage: this.ctx.storage, sendByRole: (messageFor) => this.screens.sendByRole(messageFor), log: () => this.roomLog() });
	/** Whether a song is ready to sing tonight (stems and timed lyrics). The sample songs play on the stage without prep. */
	private readonly prepared = (song: Song) => isDemoSong(song.id) || (this.prepNow?.isReadyToSing(song.id) ?? false);
	/** The host's library and the room's cheers (src/room-library.ts). */
	private readonly library = new RoomLibrary({
		storage: this.ctx.storage,
		host: async () => (await this.host()) as unknown as LibraryShelf,
		prepared: (song) => this.prepared(song),
		sendByRole: (messageFor) => this.screens.sendByRole(messageFor),
		waitUntil: (work) => this.ctx.waitUntil(work)
	});

	/** Screens added by their code, and their keys (src/screens.ts). */
	private readonly screenKeys = new RoomScreenKeys({
		env: this.env,
		storage: this.ctx.storage,
		code: async () => (await this.ctx.storage.get<string>('code')) ?? '',
		host: () => this.host(),
		owner: async () => (await this.ctx.storage.get<string>('host')) ?? '',
		online: (id) => this.ctx.getWebSockets(`scr:${id}`).some((socket) => socket.readyState === WebSocket.OPEN),
		outputs: (remembered) => this.screens.outputs(remembered),
		setSound: (id, on, screen) => this.setSound(id, on, screen),
		disconnect: (id) => {
			for (const socket of this.ctx.getWebSockets(`scr:${id}`)) {
				try {
					// As a wrong key does: the Soundstage goes back to showing a code (leaveRoom).
					socket.send(JSON.stringify({ type: 'error', reason: 'host-key' } satisfies ServerMessage));
					socket.close(4001, 'removed');
				} catch {
					// Already gone.
				}
			}
		}
	});

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		// Keep-alive pings are answered without waking the object.
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
	}

	/**
	 * Takes this code for a new night. False if the code is still in use tonight. `host` names the
	 * host's own object (a hash of the host id in their browser's cookie).
	 */
	async claim(secret: string, code: string, origin: string, host: string): Promise<boolean> {
		const taken = await this.ctx.storage.get<number>('hostSeenAt');
		if (taken !== undefined && !roomExpired(taken, Date.now())) return false;
		await this.ctx.storage.deleteAll();
		const room: RoomState = { ...emptyRoom(code), join: { url: relayJoinUrl(origin, code), code, installable: true } };
		await this.ctx.storage.put({ secretHash: await hashSecret(secret), hostSeenAt: Date.now(), room, host, origin, code });
		this.room = room;
		this.pace = null;
		this.library.forget();
		this.suggesting = null;
		this.songs.forget();
		this.forgetSongPrep();
		await this.schedule();
		// The host's screens come back by themselves; a failure here only leaves them showing a code.
		try {
			await this.screenKeys.inviteRemembered();
		} catch (error) {
			this.note('room', 'screens not invited', { error: String(error) });
		}
		return true;
	}

	/** Whether guests can join: claimed and not over. */
	async isOpen(): Promise<boolean> {
		return (await this.ctx.storage.get<string>('secretHash')) !== undefined;
	}

	/** Whether the room is open and was started by this host (a hash of their host cookie, as `claim` got it). */
	async startedBy(host: string): Promise<boolean> {
		const [secretHash, owner] = await Promise.all([this.ctx.storage.get<string>('secretHash'), this.ctx.storage.get<string>('host')]);
		return secretHash !== undefined && owner !== undefined && owner === host;
	}

	/**
	 * The host signed in to an account from the device that started this room (src/sign-in.ts): the
	 * room keeps its library and settings in the account's object from now on. Nothing changes when
	 * another host object started the room.
	 */
	/**
	 * Adds the songs that just left the stage to the History of each signed-in guest who sang them,
	 * so a guest's songs follow their account from room to room (Trevor, 2026-12-11: guests' sung
	 * songs follow them, approved accounts mockup). The host's own account already has them.
	 */
	private async songsSungAway(entries: readonly QueueEntry[], now: number, extrasFor: (entry: QueueEntry) => SungExtras): Promise<void> {
		if (!entries.length) return;
		const host = await this.ctx.storage.get<string>('host');
		for (const entry of entries) {
			for (const account of this.screens.accountsOf(singersOf(entry))) {
				if (account === host) continue;
				try {
					await this.env.HOSTS.get(this.env.HOSTS.idFromName(account)).recordSungAway(entry, now, extrasFor(entry));
				} catch (error) {
					this.note('room', 'a guest account missed a sung song', { error: String(error) });
				}
			}
		}
	}

	async changeHost(from: string, to: string): Promise<void> {
		if ((await this.ctx.storage.get<string>('host')) !== from) return;
		await this.ctx.storage.put('host', to);
		this.suggesting = null;
		await this.library.reload();
	}

	/**
	 * The host's Liked songs changed outside this room: the account liked a song from a guest
	 * device (src/sign-in.ts). The room reads the library again, so its next save keeps that like.
	 */
	async hostLibraryChanged(host: string): Promise<void> {
		if ((await this.ctx.storage.get<string>('host')) === host) await this.library.reload();
	}

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const secretHash = await this.ctx.storage.get<string>('secretHash');
		if (!secretHash) return new Response('This room has closed.', { status: 404, headers: { 'x-relay': 'gone' } });
		if (url.pathname === '/api/socket') return this.openSocket(request, url, secretHash);
		if (url.pathname === '/_relay/machine') return this.machineSocket(request);
		if (url.pathname === '/api/gpu' || url.pathname.startsWith('/api/gpu/')) return this.gpu(request, url, secretHash);
		if (url.pathname.startsWith('/api/prep/')) return this.prepRequest(request, url, secretHash);
		if (url.pathname === '/api/problems') return this.problemsRequest(request, secretHash);
		if (url.pathname === LYRICS_SETTINGS_PATH) {
			if (!(await this.isHost(request, secretHash))) return Response.json({ error: 'host-only' }, { status: 403 });
			const answer = await handleLyricsSettings(request, await this.host());
			if (request.method === 'POST' && answer.ok) {
				const saved = upgradeLyricsSettings(await answer.clone().json());
				this.wordTiming = saved.wordTiming;
			}
			return answer;
		}
		if (url.pathname === SONG_PARTS_SETTINGS_PATH) {
			if (!(await this.isHost(request, secretHash))) return Response.json({ error: 'host-only' }, { status: 403 });
			const answer = await handleSongPartsSettings(request, await this.host());
			if (request.method === 'POST' && answer.ok) this.separationModel = upgradeSongPartsSettings(await answer.clone().json()).model;
			return answer;
		}
		if (isHelpPath(url.pathname)) return this.help(request, url, secretHash);
		const screensPath = SCREENS_PATH.exec(url.pathname);
		if (screensPath) return this.screenKeys.handle(request, screensPath[1], () => this.isHost(request, secretHash));
		if (url.pathname.startsWith('/api/facts')) return this.songFacts().handle(request, url, await this.load(), () => this.isHost(request, secretHash));
		if (url.pathname === '/api/full-song') return this.fullSongs().handle(request);
		const stored = storedPathFor(url.pathname);
		if (stored && (request.method === 'GET' || request.method === 'HEAD')) return this.files().serve(stored, request);
		const songPath = SONG_DATA_PATH.exec(url.pathname);
		if (songPath) {
			const room = await this.load();
			await this.prep();
			// An id with a damaged % escape is no song's id.
			let songId: string;
			try {
				songId = decodeURIComponent(songPath[1]);
			} catch {
				return Response.json({ error: 'not-found' }, { status: 404 });
			}
			return this.songs.handle(request, room, songId, songPath[2], () => this.isHost(request, secretHash));
		}
		return Response.json({ error: 'not-found' }, { status: 404 });
	}

	private async openSocket(request: Request, url: URL, secretHash: string): Promise<Response> {
		if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
		const keyHash = await hashSecret(url.searchParams.get('key') ?? '');
		const screen = url.searchParams.get('role') === 'stage' ? await this.screenKeys.screenFor(url.searchParams.get('key') ?? '') : null;
		const admission = admit(
			url,
			(given) => given.length > 0 && sameHash(keyHash, secretHash),
			() => screen !== null
		);
		const pair = new WebSocketPair();
		const socket = pair[1];
		if ('reject' in admission) {
			socket.accept();
			const message: ServerMessage =
				admission.reject === 'reload' ? { type: 'reload' } : { type: 'error', reason: admission.reject === 'host-key' ? 'host-key' : 'unknown-screen' };
			socket.send(JSON.stringify(message));
			socket.close(4001, admission.reject);
			return new Response(null, { status: 101, webSocket: pair[0] });
		}
		const { peer } = admission;
		if (peer.role === 'guest' && peer.deviceId && (await this.screens.blocked()).includes(peer.deviceId)) {
			socket.accept();
			socket.send(JSON.stringify({ type: 'removed', blocked: true } satisfies ServerMessage));
			socket.close(4001, 'blocked');
			return new Response(null, { status: 101, webSocket: pair[0] });
		}
		const byCode = screen && peer.role === 'stage' ? screen : undefined;
		// A signed-in guest's sung songs go into their own account too (songsSungAway).
		const account = peer.role === 'guest' ? (await signedIn(request, this.env))?.account : undefined;
		this.screens.accept(socket, peer, byCode, await this.outputStart(peer, byCode, request), account);
		// A screen's Soundstage alone does not keep the night going: only a host screen does.
		if (this.screens.byHost(socket)) await this.seen();
		const room = await this.load();
		const library = await this.library.load();
		socket.send(JSON.stringify((await this.problems.messageFor(peer.role)) satisfies ServerMessage));
		socket.send(JSON.stringify(this.library.message(library, peer.role)));
		socket.send(JSON.stringify({ type: 'prep', songs: (await this.prep()).all() } satisfies ServerMessage));
		socket.send(JSON.stringify((await this.suggestions()).flags()));
		// Everyone hears the new guest count; the new screen gets the room with it.
		this.screens.announce(room);
		this.screens.sendPhones();
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		const machine = (ws.deserializeAttachment() as Partial<MachineAttachment> | null)?.machine;
		if (machine) return this.link(machine).received(message);
		if (typeof message !== 'string') return;
		const peer = this.screens.peer(ws);
		if (!peer) return ws.close(1011, 'unknown screen');
		// A guest's largest message (a song to queue, a batch of mic frames) is a few KB; a far larger
		// one is refused before it is read, so it cannot load the room (second app review, finding 26).
		if (peer.role === 'guest' && message.length > GUEST_MESSAGE_MAX) return ws.close(1009, 'message too big');
		const room = await this.load();
		const library = await this.library.load();
		// A Soundstage's or host screen's own sound, for the log (core/sound/sound-report.ts).
		const soundReport = parseSoundReport(message);
		if (soundReport) {
			if (peer.role === 'guest') return;
			let times = this.soundReports.get(ws);
			if (!times) this.soundReports.set(ws, (times = []));
			if (reportAllowed(times, Date.now())) this.note('sound', peer.role === 'admin' ? 'host screen' : 'Soundstage', soundReport);
			return;
		}
		// A screen's frame report: how smoothly it drew the last minute (core/stage/frame-health.ts).
		const frameReport = parseFrameReport(message);
		if (frameReport) {
			let times = this.frameReports.get(ws);
			if (!times) this.frameReports.set(ws, (times = []));
			const screen = peer.role === 'admin' ? 'host screen' : peer.role === 'stage' ? 'Soundstage' : 'guest screen';
			if (reportAllowed(times, Date.now(), FRAME_REPORTS_PER_MINUTE)) this.note('frames', screen, frameReport);
			return;
		}
		const suggestRequest = parseSuggestMessage(message);
		if (suggestRequest) return (await this.suggestions()).handle(ws, suggestRequest, peer);
		const now = Date.now();

		const libraryRequest = parseLibraryMessage(message);
		if (libraryRequest) {
			const outcome = applyLibraryMessage(library, room, libraryRequest, { now, newId: () => crypto.randomUUID(), role: peer.role, sender: peer.name });
			if (outcome.kind === 'error') return ws.send(JSON.stringify({ type: 'error', reason: outcome.reason } satisfies ServerMessage));
			if (outcome.room) {
				await this.save(outcome.room);
				this.screens.announce(outcome.room);
			}
			if (outcome.library) await this.library.change(outcome.library);
			(await this.suggestions()).changed();
			await this.schedule();
			return;
		}

		await this.roomMessage(peer.role === 'guest' ? message : this.largestStageDelay(message, ws), peer, ws);
	}

	/**
	 * Whether a new Soundstage or host screen plays the song (src/lib/core/screens/outputs.ts): a
	 * screen added by its code as its host left it, any other by the host's choice in this room, else
	 * the default for its kind. A phone is no output.
	 */
	private async outputStart(peer: Peer, byCode: string | undefined, request: Request): Promise<OutputStart | undefined> {
		if (peer.role === 'guest') return undefined;
		if (byCode) return { sound: await this.screenKeys.soundFor(byCode) };
		const chosen = peer.output ? parseSoundChoices(await this.ctx.storage.get('soundChoices'))[peer.output] : undefined;
		return { sound: playsSound(peer.role === 'admin' ? 'host' : 'stage', chosen), name: screenNameFrom(request.headers.get('user-agent') ?? '') };
	}

	/**
	 * The host turned the song on or off on one output (POST /api/screens/sound). A screen added by
	 * its code keeps its choice with the host (src/host.ts); any other keeps it for this room. The
	 * others then line up again on the slowest output that still plays.
	 */
	private async setSound(id: string, on: boolean, screen: boolean): Promise<void> {
		if (!screen) await this.ctx.storage.put('soundChoices', withSoundChoice(parseSoundChoices(await this.ctx.storage.get('soundChoices')), id, on));
		this.screens.setSound(id, on);
		const delay = this.screens.largestStageDelay();
		if (delay !== (await this.load()).stageDelay) await this.roomMessage(JSON.stringify({ type: 'stageDelay', seconds: delay } satisfies ClientMessage), { role: 'stage' }, null);
	}

	/**
	 * A Soundstage's delay becomes the largest of the open Soundstages' (RoomScreens.stageDelay), so
	 * each one holds its sound back to play with the slowest (src/lib/core/room/queue.ts
	 * largestStageDelay). Any other message is left as it is.
	 */
	private largestStageDelay(message: string, ws: WebSocket): string {
		const parsed = parseClientMessage(message);
		if (parsed?.type !== 'stageDelay') return message;
		return JSON.stringify({ type: 'stageDelay', seconds: this.screens.stageDelay(ws, parsed.seconds) } satisfies ClientMessage);
	}

	/**
	 * One room message, from a screen's socket or (with no socket) from the room itself when a
	 * song ends (endSongIfOver). Saves and sends what the rules return.
	 */
	private async roomMessage(message: string, peer: Peer, ws: WebSocket | null): Promise<void> {
		const room = await this.load();
		const library = await this.library.load();
		const now = Date.now();
		const cheers = await this.library.cheers();
		await this.prep();
		await this.followSong(room);
		const removing = peer.role === 'admin' ? parseClientMessage(message) : null;
		// The host closes the room now (Trevor, 2026-12-04), as when its time runs out.
		if (removing?.type === 'closeRoom') return this.end();
		const result = handleSocketText(room, message, peer, {
			now,
			newId: () => crypto.randomUUID(),
			listeners: this.screens.listeners(),
			scoring: this.scoring,
			songMap: (id) => {
				const song = songInRoom(room, id);
				return song ? this.songData.songMap(song) : null;
			},
			party: {
				cheers: (id) => cheers[id] ?? 0,
				fair: (entry) => fairInputFor(library, entry.song, this.songData.difficulty(entry.song))
			},
			roulette: () => ({ songs: rouletteSongs(library, this.prepared, room.party), present: this.screens.present(), random: Math.random }),
			present: () => this.screens.present(),
			random: Math.random
		});
		if (result.state) {
			await this.save(result.state);
			// History (with cheers and score) and the recap follow the room.
			const recorded = recordChange(library, room, result.state, now, (entry) => ({ cheers: cheers[entry.id], score: finalScore(result.state!.scores, entry.id) }));
			this.ctx.waitUntil(this.songsSungAway(songsThatLeftStage(room, result.state, now), now, (entry) => ({ cheers: cheers[entry.id], score: finalScore(result.state!.scores, entry.id) })));
			await this.library.change(updateRecap(recorded, result.state, now));
			// Each scored singer's voice learns from the song that just ended; lists may change.
			const suggestions = await this.suggestions();
			suggestions.learn(this.scoring.takePerformances());
			suggestions.changed();
			const onStage = result.state.nowPlaying?.id;
			if (Object.keys(cheers).some((id) => id !== onStage)) await this.library.saveCheers(onStage && cheers[onStage] ? { [onStage]: cheers[onStage] } : {});
		}
		const playing = (result.state ?? room).nowPlaying;
		if (playing && result.broadcast.some((out) => out.type === 'reaction')) await this.library.saveCheers({ ...cheers, [playing.id]: (cheers[playing.id] ?? 0) + 1 });
		if (result.reply) ws?.send(JSON.stringify(result.reply));
		if (result.state) await this.followSong(result.state);
		this.sendScoresSoon();
		if (removing?.type === 'removeGuest' && result.state) await this.screens.removePhone(removing.deviceId, removing.block);
		for (const out of result.broadcast) this.screens.broadcast(out);
		if (result.state) await this.followPrep();
		if (ws && this.screens.byHost(ws) && result.state) await this.seen();
		else if (result.state) await this.schedule();
	}

	/**
	 * When the song on stage has ended, the room starts the next one or lets the song go
	 * (src/lib/core/room/song-end.ts), so it moves on with no Soundstage open. It runs as the host
	 * would, through the same rules, so the song is scored and kept in history as usual.
	 */
	private async endSongIfOver(): Promise<void> {
		const room = await this.load();
		const entry = room.nowPlaying;
		if (!entry) return;
		const what = afterSong(room, (await this.prep()).status(entry.song.id), Date.now());
		if (what) await this.roomMessage(JSON.stringify({ type: what }), { role: 'admin' }, null);
	}

	async webSocketClose(ws: WebSocket): Promise<void> {
		const machine = (ws.deserializeAttachment() as Partial<MachineAttachment> | null)?.machine;
		if (machine) return this.link(machine).closed();
		const peer = this.screens.peer(ws);
		if (!peer) return;
		// The room ended (closed by the host or over): nothing to tell, and the code stays free.
		if (!(await this.isOpen())) return;
		if (this.screens.byHost(ws)) await this.seen();
		// A Soundstage or host screen left: the others may hold their sound back less now.
		const before = await this.load();
		const delay = peer.role === 'guest' ? before.stageDelay : this.screens.largestStageDelay(ws);
		if (delay !== before.stageDelay) await this.roomMessage(JSON.stringify({ type: 'stageDelay', seconds: delay } satisfies ClientMessage), { role: 'stage' }, null);
		this.screens.announce(await this.load(), ws);
		if (peer.role === 'guest') this.screens.sendPhones(ws);
	}

	private async isHost(request: Request, secretHash: string): Promise<boolean> {
		const given = request.headers.get('x-songbird-key') ?? '';
		return !!given && sameHash(await hashSecret(given), secretHash);
	}

	/**
	 * The host's rented GPU card. The account (key, settings) is kept in the host's own object
	 * (src/gpu.ts); tonight's machines are the room's (src/machines.ts), so the room adds them to
	 * the status and starts and stops them itself. Host only: it spends their money.
	 */
	private async gpu(request: Request, url: URL, secretHash: string): Promise<Response> {
		if (!(await this.isHost(request, secretHash))) return Response.json({ error: 'host-only' }, { status: 403 });
		const machines = await this.machines();
		const route = `${request.method} ${url.pathname}`;
		// The whole console, archived lines included, for the host to save (RentalProgress.svelte's Download).
		if (route === 'GET /api/gpu/console') return Response.json({ events: await machines.consoleLog() });
		if (route === 'POST /api/gpu/start') {
			await machines.startNow();
			(await this.prep()).resume();
			await this.schedule();
		} else if (route === 'POST /api/gpu/retry') {
			// "Try other machines" while starting: let these go and search again.
			await machines.stop('host');
			await machines.startNow();
			(await this.prep()).resume();
			await this.schedule();
		} else if (route === 'POST /api/gpu/replace') {
			// Replace on one machine's row in the console: {machine} is the provider's id.
			const { machine } = (await request.json().catch(() => ({}))) as { machine?: unknown };
			const role = typeof machine === 'string' ? await machines.role(machine) : null;
			if (!role || typeof machine !== 'string') return Response.json({ error: 'no-such-machine' }, { status: 409 });
			// The machine at work with songs on it: song prep moves them, then lets it go.
			if (role !== 'working' || !(await (await this.prep()).swapMachine())) await machines.letGo(machine);
			await this.schedule();
		} else if (route === 'POST /api/gpu/stop') await machines.stop('host');
		else if (route === 'DELETE /api/gpu/key') await machines.stop('signed-out');
		const forward = route === 'POST /api/gpu/start' || route === 'POST /api/gpu/retry' || route === 'POST /api/gpu/replace' || route === 'POST /api/gpu/stop' ? new Request(new URL('/api/gpu', url), { headers: request.headers }) : request;
		const answer = await (await this.host()).fetch(forward);
		if (!(answer.headers.get('content-type') ?? '').includes('json') || url.pathname === '/api/gpu/offers' || url.pathname === '/api/gpu/cards') return answer;
		const status = (await answer.json()) as Record<string, unknown>;
		const night = await machines.status();
		return Response.json({ ...status, ...night, problem: night.problem ?? status.problem }, { status: answer.status });
	}

	/**
	 * Song prep from the host screen:
	 *
	 *   POST /api/prep/retry {songId}    host only: tries a failed song again
	 *   POST /api/prep/swap              host only: sends the machine's songs to a fresh machine
	 *   POST /api/prep/recording(/choices)   host only: Change recording (src/recordings.ts)
	 */
	private async prepRequest(request: Request, url: URL, secretHash: string): Promise<Response> {
		const host = await this.host();
		if (url.pathname === RECORDING_PATH || url.pathname === RECORDING_CHOICES_PATH) {
			if (!(await this.isHost(request, secretHash))) return Response.json({ error: 'host-only' }, { status: 403 });
			return handleRecording(request, url, {
				prep: () => this.prep(),
				song: async (songId) => songInRoom(await this.load(), songId) ?? null,
				worker: async () => (await this.machines()).current(),
				save: (songId, pick) => host.saveRecording(songId, pick),
				saved: (songId) => host.recording(songId),
				linked: new MusicBrainzVideoFinder(),
				changed: async (song) => {
					await this.problems.clear({ songId: song.id });
					await this.fullSongs().forget(song.id);
					await this.followPrep();
					await this.schedule();
				},
				log: (message) => this.note('prep', message)
			});
		}
		if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
		if (!(await this.isHost(request, secretHash))) return Response.json({ error: 'host-only' }, { status: 403 });
		const prep = await this.prep();
		if (url.pathname === '/api/prep/retry') {
			const { songId } = (await request.json().catch(() => ({}))) as { songId?: unknown };
			if (typeof songId !== 'string' || !prep.retry(songId)) return new Response('Nothing to retry', { status: 409 });
			await this.problems.clear({ songId });
			await this.schedule();
			return Response.json({ ok: true });
		}
		if (url.pathname === '/api/prep/swap') return (await prep.swapMachine()) ? Response.json({ ok: true }) : new Response('No machine has songs', { status: 409 });
		return Response.json({ error: 'not-found' }, { status: 404 });
	}

	/** The diagnostics file and Report a problem (src/help.ts). Host only. */
	private async help(request: Request, url: URL, secretHash: string): Promise<Response> {
		return handleHelp(request, url, {
			isHost: () => this.isHost(request, secretHash),
			room: () => this.load(),
			problems: () => this.problems.load(),
			log: this.roomLog(),
			secrets: async () => {
				const room = await this.load();
				const { key } = await (await this.host()).gpuForRoom();
				return [key ?? '', room.join.url ?? '', room.join.code ?? '', room.code];
			}
		});
	}

	/**
	 * The relay's own YouTube search (src/youtube-search.ts), one for the room so a refusal pauses
	 * it for prep, Change recording and Full song alike. Each failure goes to the room's log.
	 */
	private readonly youtube = loggedSearch(new YouTubeSearch(), (message, detail) => this.note('youtube-search', message, detail));

	/** The Full song player's videos for song pages, guests' and the host's (src/full-song.ts). */
	private fullSongs(): RoomFullSongs {
		this.fullSongsNow ??= new RoomFullSongs({
			storage: this.ctx.storage,
			finders: [
				new PrepVideoFinder(async (songId) => {
					const source = (await this.prep()).status(songId)?.source;
					if (source?.sourceId === 'youtube') return source.ref;
					// The recording the host picked in an earlier room.
					return (await (await this.host()).recording(songId))?.ref ?? linkedVideo({ id: songId }) ?? undefined;
				}),
				new MusicBrainzVideoFinder(),
				// The relay's own search, then the machine already running for songs; like story facts,
				// it never rents one.
				new SearchVideoFinder(searchInOrder([this.youtube, new MachineSearch(async () => (await this.machines()).current())]))
			],
			embed: new YouTubeEmbedCheck(),
			log: (message) => this.note('full-song', message)
		});
		return this.fullSongsNow;
	}

	private songFacts(): RoomFacts {
		// RPC results lose readonly tuples in their type; the values are the SongFacts the host keeps.
		this.factsNow ??= new RoomFacts(
			async () => (await this.host()) as unknown as FactShelf,
			undefined,
			(message, detail) => this.note('facts', message, detail),
			// Simple rules unless worker/profile.json names a text model; a model uses the machine
			// already running for songs and never rents one.
			WORKER_PROFILE.worker.textModel ? new MachineFactPicker(WORKER_PROFILE.worker.textModel, async () => (await this.machines()).current()) : RULE_PICKER
		);
		return this.factsNow;
	}

	/** The room's log (src/room-log.ts), also written to the Worker's own logs. */
	private roomLog(): RoomLog {
		return new RoomLog(this.ctx.storage.sql);
	}

	private note(area: string, message: string, detail?: unknown): void {
		console.log(`[${area} ${this.room?.join.code ?? ''}] ${message}`, detail === undefined ? '' : JSON.stringify(detail));
		this.roomLog().add('info', area, message, detail);
	}

	/** The host screen's alerts (src/room-problems.ts). Retrying prepares the songs again. */
	private async problemsRequest(request: Request, secretHash: string): Promise<Response> {
		const answer = await this.problems.handle(
			request,
			() => this.isHost(request, secretHash),
			async (songIds) => {
				const prep = await this.prep();
				for (const songId of songIds) prep.retry(songId);
			}
		);
		if (answer.ok) await this.schedule();
		return answer;
	}

	/**
	 * A rented machine connecting out to the room (processor/src/tunnel.rs). Its token, made when
	 * it was rented, must match one of tonight's machines; an older socket of the same machine is
	 * closed.
	 */
	private async machineSocket(request: Request): Promise<Response> {
		const report = request.method === 'POST' && request.headers.get('upgrade') !== 'websocket';
		if (!report && request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
		const token = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(request.headers.get('authorization') ?? '')?.[1];
		const hash = token ? await hashSecret(token) : null;
		const machines = await this.machines();
		const machine = hash ? await machines.machineForToken(hash) : null;
		if (!machine || !hash) return new Response('Not one of tonight\'s machines', { status: 403 });
		// The start script's hello and steps, before the worker connects (src/lib/core/prep/machine-report.ts).
		if (report) {
			const known = await machines.report(hash, (await textUpTo(request, MAX_REPORT_BYTES)) ?? '');
			if (known) await this.schedule();
			return new Response(known ? 'ok' : 'Not a report', { status: known ? 200 : 400 });
		}
		for (const old of this.ctx.getWebSockets(`m:${machine}`)) old.close(4000, 'replaced');
		this.link(machine).closed('the machine connected again');
		const pair = new WebSocketPair();
		this.ctx.acceptWebSocket(pair[1], ['machine', `m:${machine}`]);
		pair[1].serializeAttachment({ machine } satisfies MachineAttachment);
		await this.schedule();
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	/** One machine's end of its socket. */
	private link(machine: string): MachineLink {
		let link = this.links.get(machine);
		if (!link) {
			link = new MachineLink(() => this.ctx.getWebSockets(`m:${machine}`).find((socket) => socket.readyState === WebSocket.OPEN) ?? null);
			this.links.set(machine, link);
		}
		return link;
	}

	/** Tonight's machines, made once per wake. */
	private async machines(): Promise<RoomMachines> {
		if (this.machinesNow) return this.machinesNow;
		const room = await this.load();
		const hostName = (await this.ctx.storage.get<string>('host')) ?? '';
		const origin = (await this.ctx.storage.get<string>('origin')) ?? '';
		const code = (await this.ctx.storage.get<string>('code')) ?? room.join.code ?? '';
		this.machinesNow = new RoomMachines({
			storage: this.ctx.storage,
			host: async () => (await this.host()).gpuForRoom(),
			partsModel: async () => (await (await this.host()).songPartsSettings()).model,
			history: async () => (await this.host()).gpuHistory(),
			saveHistory: async (change) => {
				const host = await this.host();
				await host.saveGpuHistory(change(await host.gpuHistory()));
			},
			worker: (machine) => this.link(machine),
			roomUrl: `${origin.replace(/^http/, 'ws')}/_relay/machine/${code}`,
			label: roomMachineLabel(hostName, code),
			newToken: async () => {
				const token = randomToken();
				return { token, hash: await hashSecret(token) };
			},
			providers: gpuProviders,
			bundleUrl: this.env.GPU_BUNDLE_URL,
			image: this.env.GPU_IMAGE,
			log: (message, detail) => this.note('gpu', message, detail)
		});
		return this.machinesNow;
	}

	private files(): SongFiles {
		this.filesNow ??= new SongFiles(this.ctx.storage.sql);
		return this.filesNow;
	}

	/** Song prep, read from storage once per wake. */
	private prep(): Promise<RoomPrep> {
		this.preparing ??= (async () => {
			const machines = await this.machines();
			this.wordTiming = await this.host()
				.then(async (host) => (await host.lyricsSettings()).wordTiming)
				.catch(() => DEFAULT_WORD_TIMING);
			this.separationModel = await this.host()
				.then(async (host) => (await host.songPartsSettings()).model)
				.catch(() => DEFAULT_SEPARATION_MODEL);
			const prep = await RoomPrep.open({
				storage: this.ctx.storage,
				files: this.files(),
				machines,
				// The host's pick from an earlier room, else the video of a song added from a link.
				picked: async (song) => (await (await this.host()).recording(song.id).catch(() => null)) ?? (await linkedRecording(song)),
				videoMode: () => this.room?.display.video ?? false,
				separationModel: () => this.separationModel,
				search: this.youtube,
				onChange: (songs) => {
					this.screens.broadcast({ type: 'prep', songs });
					this.ctx.waitUntil(this.followPrep());
				},
				onFailed: (song, code, detail, cause) =>
					this.ctx.waitUntil(this.problems.report(code, { songId: song.id, subject: song.title, detail, ...(isGpuProblem(cause) ? { cause } : {}) })),
				// The room takes the recording's length when it follows prep (followPrep), which onChange starts.
				onPlayable: (songId) => this.ctx.waitUntil(this.problems.clear({ songId })),
				log: (message, detail) => this.note('prep', message, detail)
			});
			this.prepNow = prep;
			return prep;
		})();
		return this.preparing;
	}

	/** Forgets what this wake knew of song prep (a new room starts). */
	private forgetSongPrep(): void {
		this.links.clear();
		this.followed = null;
		this.machinesNow = null;
		this.preparing = null;
		this.prepNow = null;
		this.filesNow = null;
		this.problems.forget();
	}

	/**
	 * After any change to the room or to prep: prepare what the room needs, and hold the song on
	 * stage until it can play (src/lib/core/prep/prep.ts).
	 */
	private async followPrep(): Promise<void> {
		const prep = await this.prep();
		const room = await this.load();
		this.ctx.waitUntil(this.songFacts().ahead(room));
		const tonight = songsToPrepare(room).filter((song) => !isDemoSong(song.id));
		prep.want(tonight);
		const freed = prep.free(new Set(tonight.map((song) => song.id)), songFilesLimit(this.env));
		if (freed.length) console.log('[prep] freed room storage', JSON.stringify(freed));
		// Each song takes its recording's real length, also one added again after it was prepared.
		const timed = withRecordingLengths(room, (songId) => prep.status(songId)?.seconds);
		const next = this.planWhenMapped(applyPrepToPlayback(timed, (songId) => isDemoSong(songId) || prep.isReadyToSing(songId), Date.now()));
		if (next !== room) {
			await this.save(next);
			this.screens.announce(next);
			// A song let go once its files arrived has a new end time.
			await this.schedule();
		}
		const now = next.nowPlaying;
		const slow = now ? slowSongOnStage(next, prep.status(now.song.id), Date.now()) : null;
		const told = (await this.problems.load()).some((problem) => problem.code === 'prep-slow');
		if (slow && !told) await this.problems.report('prep-slow', { songId: slow.song.id, subject: slow.song.title });
		if (!slow && told) await this.problems.clear({ code: 'prep-slow' });
		await this.followSong(next);
		if (prep.busy) await this.schedule();
	}

	/**
	 * Plans the song on stage (skips, trims, endings on bar lines) once its song map is here, if it
	 * started before its lyrics or beats arrived and has not begun yet.
	 */
	private planWhenMapped(room: RoomState): RoomState {
		const entry = room.nowPlaying;
		if (!entry || !room.playback || room.playback.plan || songSecondsAt(room, Date.now()) > 0) return room;
		const map = this.songData.songMap(entry.song);
		return map ? withPlan(room, { songMap: () => map }) : room;
	}

	/** Points live scoring at the song on stage, with each singer's lines (duets and groups). */
	private async followSong(room: RoomState): Promise<void> {
		const entry = room.nowPlaying;
		// With finding the tune off (Pitch and scoring) no melody is read.
		if (!entry || !room.scoring.tune) {
			this.followed = null;
			return this.scoring.setSong(null, null);
		}
		const saved = await this.songs.savedParts(entry.song.id);
		// Every room message comes through here, a mic's pitch many times a second. Nothing is
		// worked out again while the entry, its singers and parts, the stored files and the
		// host's Word timing choice are all as they were.
		const key = JSON.stringify([entry.id, entry.song.id, entry.song.duration, singersOf(entry), entry.cast ?? null, entry.battle?.format ?? null, this.files().revision, this.wordTiming, this.stemFolder(entry.song.id)]);
		if (this.followed?.key === key && this.followed.saved === saved) return;
		this.scoring.setSong(entry.id, this.songData.melody(entry.song));
		this.scoring.setRanges(this.songData.ranges(entry, saved));
		this.scoring.setMelodies(this.songData.melodies(entry, saved));
		this.followed = { key, saved };
	}

	/** Sends the live scores a quarter second from now, once, while anyone is being scored. */
	private sendScoresSoon(): void {
		if (this.scoreTimer || !this.scoring.entryId) return;
		this.scoreTimer = setTimeout(() => {
			this.scoreTimer = null;
			const update = this.scoring.flush();
			if (update) this.screens.broadcast(update);
		}, 250);
	}

	/** Song suggestions for this room, made once per wake. */
	private suggestions(): Promise<Suggestions> {
		this.suggesting ??= (async () => {
			const stored = (await (await this.host()).suggestions()) as SuggestStored;
			await this.library.load();
			return new Suggestions({
				stored,
				save: async (what, value) => (await this.host()).saveSuggestions(what, value),
				watchers: this.screens.watchers,
				library: () => this.library.now ?? emptyLibrary(),
				room: () => this.room ?? emptyRoom(''),
				catalog,
				isPrepared: this.prepared,
				readMelody: async (song) => {
					await this.prep();
					return this.songData.melody(song);
				},
				duetRanges: async (song) => {
					await this.prep();
					return this.songData.duetRanges(song, await this.songs.savedParts(song.id));
				},
				publish: (message) => this.screens.broadcast(message)
			});
		})();
		return this.suggesting;
	}

	async webSocketError(ws: WebSocket): Promise<void> {
		await this.webSocketClose(ws);
	}

	/**
	 * Wakes for two things: the recap, which shows by itself after a quiet hour
	 * (library.ts updateRecap), and the end of the night, once no host screen has been seen for
	 * the room's time to live. Then every screen is closed, the room is deleted and its code is
	 * free again.
	 */
	async alarm(): Promise<void> {
		const now = Date.now();
		let clean = false;
		try {
			// A closed room keeps nothing, not even its pace.
			if (!(await this.isOpen())) return;
			// Counted before the work, so a run that fails still counts (src/lib/core/room/alarm-pace.ts).
			await this.savePace(alarmStarted(await this.alarmPace(), now));
			const ended = await this.alarmSteps(now);
			if (ended === 'ended') return;
			clean = ended === 'clean';
		} catch (error) {
			// The alarm never throws: Cloudflare would run it again by itself
			// (https://developers.cloudflare.com/durable-objects/api/alarms/), outside the pace.
			this.note('room', 'alarm failed', { error: String(error) });
		}
		try {
			if (!(await this.isOpen())) return;
			await this.savePace(alarmFinished(await this.alarmPace(), clean));
			// After a failure the next alarm may be missing or far away (schedule only ticks every 30 s
			// while it can see a machine or a song in prep), so try again soon; the pace then moves
			// whatever the steps set to no earlier than it allows.
			const set = await this.ctx.storage.getAlarm();
			const soon = Date.now() + MACHINE_TICK_MS;
			await this.setAlarm(clean || (set !== null && set <= soon) ? (set ?? soon) : soon);
		} catch (error) {
			this.note('room', 'next alarm not set', { error: String(error) });
		}
	}

	/** The work of one alarm run. 'ended' when the run ended the room. */
	private async alarmSteps(now: number): Promise<'clean' | 'failed' | 'ended'> {
		// A room made before rooms named their host's object has no host to ask for settings or
		// the GPU key, so nothing in it can work: end it. Such a room's alarm failed every few
		// seconds and never ended it (relay logs, 2026-12-05 18:08 UTC: "The room has no host").
		if (!(await this.ctx.storage.get<string>('host'))) {
			await this.end();
			return 'ended';
		}
		// Over first: ending needs nothing else to work.
		const seenAt = (await this.ctx.storage.get<number>('hostSeenAt')) ?? 0;
		if (!this.screens.hostScreens() && roomExpired(seenAt, now)) {
			await this.end();
			return 'ended';
		}
		// Each step by itself (src/alarm-steps.ts): one that throws is noted, and the rest still run.
		const clean = await runAlarmSteps(
			[
				['song end', () => this.endSongIfOver()],
				// The room's machines: failsafes and machines still starting; and songs still to prepare.
				['machines', async () => (await this.machines()).tick()],
				['prep', () => this.followPrep()],
				['recap', async () => this.library.change(updateRecap(await this.library.load(), await this.load(), now))],
				['next alarm', () => (this.screens.hostScreens() ? this.seen() : this.schedule())]
			],
			(name, error) => this.note('room', `alarm step failed: ${name}`, { error: String(error) })
		);
		return clean ? 'clean' : 'failed';
	}

	/** How often the alarm has run (src/lib/core/room/alarm-pace.ts). Deleted with the room. */
	private async alarmPace(): Promise<AlarmPace> {
		this.pace ??= (await this.ctx.storage.get<AlarmPace>('alarmPace')) ?? emptyAlarmPace();
		return this.pace;
	}

	private async savePace(pace: AlarmPace): Promise<void> {
		this.pace = pace;
		await this.ctx.storage.put('alarmPace', pace);
	}

	/**
	 * Every alarm the room sets goes through here, so no step, request or failure can set one
	 * sooner than the pace allows (src/lib/core/room/alarm-pace.ts).
	 */
	private async setAlarm(wanted: number): Promise<void> {
		const pace = await this.alarmPace();
		const now = Date.now();
		const at = pacedAlarmAt(pace, wanted, now, this.screens.hostScreens() > 0);
		if (hourUsedUp(pace, now) && this.pacedHour !== pace.hourStart) {
			// Once an hour at most: a room that gets here has gone wrong, and its log says so.
			this.pacedHour = pace.hourStart;
			this.note('room', 'alarm ran too often this hour; waiting for the hour to end', { runs: pace.runsThisHour, until: new Date(at).toISOString() });
		}
		await this.ctx.storage.setAlarm(at);
	}

	/**
	 * Ends the room: tonight's machines stop, every screen is closed and the room is deleted, so
	 * its code is free again. Screens then find no room and go to the room-code page
	 * (room.svelte.ts checkRoom). Liked songs and History stay in the host's own object.
	 */
	private async end(): Promise<void> {
		// The room is deleted whatever happens here; the machines' own timers stop any left.
		try {
			const machines = await this.machines();
			await machines.stop('closing');
			await machines.cleanUp();
		} catch (error) {
			this.note('gpu', 'machines not stopped as the room ended', { error: String(error) });
		}
		for (const socket of this.ctx.getWebSockets()) {
			try {
				socket.close(1001, 'room closed');
			} catch {
				// Already gone.
			}
		}
		await this.ctx.storage.deleteAll();
		this.room = null;
		this.pace = null;
		this.library.forget();
		this.suggesting = null;
		this.forgetSongPrep();
	}

	private async load(): Promise<RoomState> {
		// A room outlives a deploy: fields added since it was saved get their defaults, so new
		// rules never meet a room without them (a song added after the Queue settings deploy
		// threw on the missing queueSettings, 2026-12-05).
		if (!this.room) {
			const saved = await this.ctx.storage.get<RoomState>('room');
			this.room = saved ? upgradeRoom(saved) : null;
		}
		if (!this.room) throw new Error('The room has no state');
		return this.room;
	}

	private async save(room: RoomState): Promise<void> {
		this.room = room;
		await this.ctx.storage.put('room', room);
	}

	/** The host's own object, named when the night was claimed. */
	private async host(): Promise<DurableObjectStub<import('./host.ts').Host>> {
		const name = await this.ctx.storage.get<string>('host');
		if (!name) throw new Error('The room has no host');
		return this.env.HOSTS.get(this.env.HOSTS.idFromName(name));
	}

	/** A host screen was here: the night goes on for another full time to live. */
	private async seen(): Promise<void> {
		await this.ctx.storage.put('hostSeenAt', Date.now());
		await this.schedule();
	}

	/** Sets the alarm for the earliest of the end of the night and the automatic recap. */
	private async schedule(): Promise<void> {
		const seenAt = (await this.ctx.storage.get<number>('hostSeenAt')) ?? Date.now();
		let at = seenAt + RELAY_ROOM_TTL_MS;
		const room = this.room ?? (await this.ctx.storage.get<RoomState>('room'));
		const library = this.library.now;
		const latest = library?.nights[0];
		if (room && latest && !library?.recap && library?.recapped !== latest.id && !room.nowPlaying && room.queue.length === 0) {
			at = Math.min(at, Math.max(Date.now(), latest.lastAt + AUTO_RECAP_MS));
		}
		// Every 30 s while a machine is up or starting, or songs are still being prepared. Both are
		// read here, not only when this wake already read them: a room woken by a screen joining
		// would otherwise replace the 30 s alarm with the room's end while a machine is still up.
		// When they cannot be read, the alarm stays close.
		let working = true;
		let starting = false;
		let prep: RoomPrep | null = null;
		try {
			const machines = await this.machines();
			prep = await this.prep();
			working = (await machines.active()) || prep.busy;
			starting = await machines.starting();
		} catch (error) {
			this.note('room', 'machines and prep not read for the next alarm', { error: String(error) });
		}
		if (working) at = Math.min(at, Date.now() + (starting ? STARTING_TICK_MS : MACHINE_TICK_MS));
		// The end of the song on stage, so the next one starts by itself (endSongIfOver).
		const songEnd = room?.nowPlaying ? songEndsAt(room, prep?.status(room.nowPlaying.song.id)) : null;
		if (songEnd !== null) at = Math.min(at, Math.max(Date.now(), songEnd));
		// The end of the countdown for a song not ready to sing, so it is held then (holdForPrep), not
		// left to run its whole length with no sound (second app review, finding 22).
		const playback = room?.playback;
		if (room?.nowPlaying && playback && !playback.held && playback.pausedAt === null && playback.startedAt > Date.now() && !prep?.isReadyToSing(room.nowPlaying.song.id))
			at = Math.min(at, playback.startedAt);
		await this.setAlarm(at);
	}
}


/**
 * Characters in one message from a guest device. Our own number: a queued song with its colours and
 * every field is under 2 KB, and a mic sends at most 100 pitch frames at a time (MAX_FRAMES_PER_MESSAGE), under 2 KB;
 * Cloudflare itself takes up to 32 MiB (https://developers.cloudflare.com/durable-objects/platform/limits/).
 */
const GUEST_MESSAGE_MAX = 64 * 1024;

function randomToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Most bytes of song files a room keeps before it deletes the songs prepared longest ago that are
 * not on stage or queued. A room's storage holds at most 1 GB on the Workers Free plan and 10 GB on
 * Workers Paid (https://developers.cloudflare.com/durable-objects/platform/limits/); the default
 * leaves room under the Free limit for everything else the room keeps (our own choice).
 * `ROOM_SONG_FILES_MB` raises it on Workers Paid.
 */
function songFilesLimit(env: Env): number {
	const mb = Number(env.ROOM_SONG_FILES_MB);
	return (Number.isFinite(mb) && mb > 0 ? mb : 800) * 1_000_000;
}
