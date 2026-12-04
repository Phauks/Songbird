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
 * Favorites, history and the recap belong to the host, not the night: they live in the host's
 * own object (src/host.ts) and are read once per wake.
 *
 * Song suggestions (src/suggestions.ts) also run here; their settings and singers' voices are
 * kept in the host's object too.
 *
 * The host can take a phone out of the room (`removeGuest`): its sockets close, and a blocked
 * phone's device id is kept until the night ends, so it cannot come back tonight. The host's
 * screens get the list of phones (`phones`) whenever one comes or goes.
 *
 * Song prep runs here too (plan step 4): the room rents tonight's GPU machine with the host's key
 * (src/machines.ts), the machine connects out to the room at /_relay/machine/<CODE> with the
 * one-off token it was rented with (src/machine-link.ts), songs are prepared on it (src/prep.ts)
 * and their files are kept in the room's own storage for the night (src/song-files.ts). Its socket
 * is tagged `machine` and `m:<machine id>`, never `screen`.
 *
 * Not here yet (later steps of the plan): lyrics, melody and the other song files by song id,
 * photos and pictures. Their requests get "not found" for now.
 */
import { DurableObject } from 'cloudflare:workers';
import { admit, handleSocketText, type Peer } from '../../src/lib/core/room/hub.ts';
import { newRoomCode, parseClientMessage, type ServerMessage } from '../../src/lib/core/room/protocol.ts';
import { phoneList, withBlocked } from '../../src/lib/core/room/phones.ts';
import { emptyRoom, type RoomState } from '../../src/lib/core/room/queue.ts';
import { hashSecret, relayJoinUrl, RELAY_ROOM_TTL_MS, roomExpired, sameHash } from '../../src/lib/core/joining/relay.ts';
import { fairInputFor } from '../../src/lib/core/party/fair-input.ts';
import { rouletteSongs } from '../../src/lib/core/party/roulette-pool.ts';
import {
	applyLibraryMessage,
	AUTO_RECAP_MS,
	emptyLibrary,
	libraryView,
	parseLibraryMessage,
	recordChange,
	updateRecap,
	type Library
} from '../../src/lib/core/songs/library.ts';
import type { Song } from '../../src/lib/core/songs/songs.ts';
import { parseSuggestMessage } from '../../src/lib/core/suggest/messages.ts';
import { parseSong } from '../../src/lib/core/room/protocol.ts';
import { finalScore, LiveScoring } from '../../src/lib/core/singing/live-score.ts';
import { addProblem, clearProblems, describe as describeProblem, forAudience, type Problem, type ProblemCode } from '../../src/lib/core/errors/problems.ts';
import { isGpuProblem } from '../../src/lib/core/prep/rented-gpu.ts';
import { problemsToRetry } from '../../src/lib/core/errors/alerts.ts';
import { applyPrepToPlayback, slowSongOnStage, songsToPrepare, withRecordingLength } from '../../src/lib/core/prep/prep.ts';
import { gpuProviders } from '../../box/gpu-providers.ts';
import { handleHelp, isHelpPath } from './help.ts';
import { MachineLink } from './machine-link.ts';
import { RoomLog } from './room-log.ts';
import { RoomMachines, roomMachineLabel } from './machines.ts';
import { RoomPrep } from './prep.ts';
import { isDemoSong } from '../../src/lib/core/stage/demo-stage.ts';
import { SongFiles, storedPathFor } from './song-files.ts';
import { catalog } from './catalog.ts';
import type { Env } from './index.ts';
import { Suggestions, type Socket, type SuggestStored, type SuggestWatch, type SuggestWatchers } from './suggestions.ts';

/** What a socket keeps through hibernation: who it is, and the suggestions it looks at. */
interface Attachment {
	peer: Peer;
	watch?: SuggestWatch;
	/** When this socket opened (server ms), for the host's phone list. */
	joinedAt?: number;
}

/** What a rented machine's socket keeps: which machine it is. */
interface MachineAttachment {
	machine: string;
}

/** How often the room wakes while a machine is up or songs are being prepared (as the desktop room server did). */
const MACHINE_TICK_MS = 30_000;

export class Room extends DurableObject<Env> {
	/** The room, read from storage once per wake. */
	private room: RoomState | null = null;
	/** The host's favorites and history, read from the host's object once per wake. */
	private library: Library | null = null;
	/** Cheers sent during each song on stage, by queue entry id, for history and the party tally. */
	private cheers: Record<string, number> | null = null;
	/**
	 * Scoring of the song on stage. It lives in memory: the object stays awake while phones send
	 * pitch readings, and a song's score starts over if it ever sleeps in the middle of one.
	 */
	private readonly scoring = new LiveScoring();
	/**
	 * Album art for saved songs, looked up again from the catalogue when shown and kept in memory
	 * only, so no Deezer art addresses are stored (Deezer's developer terms, 27 Oct 2026).
	 */
	private readonly art = new Map<string, string | null>();
	/** Song suggestions, made once per wake from what the host's object keeps. */
	private suggesting: Promise<Suggestions> | null = null;
	/** Each rented machine's end of its socket, by machine id (made when first used in a wake). */
	private readonly links = new Map<string, MachineLink>();
	private machinesNow: RoomMachines | null = null;
	/** Song prep, read from storage once per wake; `prepNow` once it is read. */
	private preparing: Promise<RoomPrep> | null = null;
	private prepNow: RoomPrep | null = null;
	private filesNow: SongFiles | null = null;
	/** The night's problems (src/lib/core/errors/problems.ts), read once per wake. */
	private problems: Problem[] | null = null;
	/** Whether a song is ready to sing tonight. The sample songs play on the stage without prep. */
	private readonly prepared = (song: Song) => isDemoSong(song.id) || (this.prepNow?.isPlayable(song.id) ?? false);
	/** Which sockets look at suggestions, kept on each socket so it lasts while the object sleeps. */
	private readonly watchers: SuggestWatchers = {
		set: (ws, watch) => {
			const socket = ws as WebSocket;
			socket.serializeAttachment({ ...(socket.deserializeAttachment() as Attachment), watch } satisfies Attachment);
		},
		delete: (ws) => {
			const socket = ws as WebSocket;
			const attachment = socket.deserializeAttachment() as Attachment | null;
			if (attachment?.watch) socket.serializeAttachment({ peer: attachment.peer, joinedAt: attachment.joinedAt } satisfies Attachment);
		},
		all: () =>
			this.ctx
				.getWebSockets('screen')
				.filter((socket) => socket.readyState === WebSocket.OPEN)
				.flatMap((socket) => {
					const watch = (socket.deserializeAttachment() as Attachment | null)?.watch;
					return watch ? [[socket, watch] as [Socket, SuggestWatch]] : [];
				})
	};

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
		const room: RoomState = { ...emptyRoom(newRoomCode()), join: { url: relayJoinUrl(origin, code), code, installable: true } };
		await this.ctx.storage.put({ secretHash: await hashSecret(secret), hostSeenAt: Date.now(), room, host, origin, code });
		this.room = room;
		this.library = null;
		this.cheers = null;
		this.suggesting = null;
		this.forgetSongPrep();
		await this.schedule();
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

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const secretHash = await this.ctx.storage.get<string>('secretHash');
		if (!secretHash) return new Response('This room has closed.', { status: 404, headers: { 'x-relay': 'gone' } });
		if (url.pathname === '/api/socket') return this.openSocket(request, url, secretHash);
		if (url.pathname === '/_relay/machine') return this.machineSocket(request);
		if (url.pathname === '/api/gpu' || url.pathname.startsWith('/api/gpu/')) return this.gpu(request, url, secretHash);
		if (url.pathname.startsWith('/api/prep/')) return this.prepRequest(request, url, secretHash);
		if (url.pathname === '/api/problems') return this.problemsRequest(request, secretHash);
		if (isHelpPath(url.pathname)) return this.help(request, url, secretHash);
		const stored = storedPathFor(url.pathname);
		if (stored && (request.method === 'GET' || request.method === 'HEAD')) return this.files().serve(stored, request);
		return Response.json({ error: 'not-found' }, { status: 404 });
	}

	private async openSocket(request: Request, url: URL, secretHash: string): Promise<Response> {
		if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
		const keyHash = await hashSecret(url.searchParams.get('key') ?? '');
		const admission = admit(url, (given) => given.length > 0 && sameHash(keyHash, secretHash));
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
		if (peer.role === 'guest' && peer.deviceId && (await this.blocked()).includes(peer.deviceId)) {
			socket.accept();
			socket.send(JSON.stringify({ type: 'removed', blocked: true } satisfies ServerMessage));
			socket.close(4001, 'blocked');
			return new Response(null, { status: 101, webSocket: pair[0] });
		}
		this.ctx.acceptWebSocket(socket, ['screen', peer.role]);
		socket.serializeAttachment({ peer, joinedAt: Date.now() } satisfies Attachment);
		if (peer.role !== 'guest') await this.seen();
		const room = await this.load();
		const library = await this.loadLibrary();
		socket.send(JSON.stringify({ type: 'problems', problems: forAudience(await this.loadProblems(), peer.role) } satisfies ServerMessage));
		socket.send(JSON.stringify(this.libraryMessage(library)));
		socket.send(JSON.stringify({ type: 'prep', songs: (await this.prep()).all() } satisfies ServerMessage));
		socket.send(JSON.stringify((await this.suggestions()).flags()));
		// Everyone hears the new guest count; the new screen gets the room with it.
		this.announce(room);
		this.sendPhones();
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
		const machine = (ws.deserializeAttachment() as Partial<MachineAttachment> | null)?.machine;
		if (machine) return this.link(machine).received(message);
		if (typeof message !== 'string') return;
		const peer = (ws.deserializeAttachment() as Attachment | null)?.peer;
		if (!peer) return ws.close(1011, 'unknown screen');
		const room = await this.load();
		const library = await this.loadLibrary();
		const suggestRequest = parseSuggestMessage(message, parseSong);
		if (suggestRequest) return (await this.suggestions()).handle(ws, suggestRequest, peer);
		const now = Date.now();

		const libraryRequest = parseLibraryMessage(message);
		if (libraryRequest) {
			const outcome = applyLibraryMessage(library, room, libraryRequest, { now, newId: () => crypto.randomUUID(), role: peer.role, sender: peer.name });
			if (outcome.kind === 'error') return ws.send(JSON.stringify({ type: 'error', reason: outcome.reason } satisfies ServerMessage));
			if (outcome.room) {
				await this.save(outcome.room);
				this.announce(outcome.room);
			}
			if (outcome.library) await this.changeLibrary(outcome.library);
			(await this.suggestions()).changed();
			await this.schedule();
			return;
		}

		const cheers = await this.loadCheers();
		const removing = peer.role === 'admin' ? parseClientMessage(message) : null;
		const result = handleSocketText(room, message, peer, {
			now,
			newId: () => crypto.randomUUID(),
			listeners: this.listeners(),
			scoring: this.scoring,
			party: {
				cheers: (id) => cheers[id] ?? 0,
				fair: (entry) => fairInputFor(library, entry.song, null)
			},
			roulette: () => ({ songs: rouletteSongs(library, this.prepared, room.party), present: this.present(), random: Math.random }),
			present: () => this.present(),
			random: Math.random
		});
		if (result.state) {
			await this.save(result.state);
			// History (with cheers and score) and the recap follow the room.
			const recorded = recordChange(library, room, result.state, now, (entry) => ({ cheers: cheers[entry.id], score: finalScore(result.state!.scores, entry.id) }));
			await this.changeLibrary(updateRecap(recorded, result.state, now));
			// Each scored singer's voice learns from the song that just ended; lists may change.
			const suggestions = await this.suggestions();
			suggestions.learn(this.scoring.takePerformances());
			suggestions.changed();
			const onStage = result.state.nowPlaying?.id;
			if (Object.keys(cheers).some((id) => id !== onStage)) await this.saveCheers(onStage && cheers[onStage] ? { [onStage]: cheers[onStage] } : {});
		}
		const playing = (result.state ?? room).nowPlaying;
		if (playing && result.broadcast.some((out) => out.type === 'reaction')) await this.saveCheers({ ...cheers, [playing.id]: (cheers[playing.id] ?? 0) + 1 });
		if (result.reply) ws.send(JSON.stringify(result.reply));
		if (removing?.type === 'removeGuest' && result.state) await this.removePhone(removing.deviceId, removing.block);
		for (const out of result.broadcast) this.broadcast(out);
		if (result.state) await this.followPrep();
		if (peer.role !== 'guest' && result.state) await this.seen();
		else if (result.state) await this.schedule();
	}

	async webSocketClose(ws: WebSocket): Promise<void> {
		const machine = (ws.deserializeAttachment() as Partial<MachineAttachment> | null)?.machine;
		if (machine) return this.link(machine).closed();
		const peer = (ws.deserializeAttachment() as Attachment | null)?.peer;
		if (!peer) return;
		if (peer.role !== 'guest') await this.seen();
		this.announce(await this.load(), ws);
		if (peer.role === 'guest') this.sendPhones(ws);
	}

	/** Closes every socket of one phone, telling it why; a blocked phone stays out for the night. */
	private async removePhone(deviceId: string, block: boolean): Promise<void> {
		if (block) await this.ctx.storage.put('blocked', withBlocked(await this.blocked(), deviceId));
		const text = JSON.stringify({ type: 'removed', blocked: block } satisfies ServerMessage);
		for (const socket of this.ctx.getWebSockets('guest')) {
			if ((socket.deserializeAttachment() as Attachment | null)?.peer.deviceId !== deviceId) continue;
			try {
				socket.send(text);
				socket.close(4001, block ? 'blocked' : 'removed');
			} catch {
				// Already gone.
			}
		}
		this.sendPhones();
	}

	private async blocked(): Promise<string[]> {
		return (await this.ctx.storage.get<string[]>('blocked')) ?? [];
	}

	/** The phone list, to the host's screens only. `leaving` is a socket on its way out. */
	private sendPhones(leaving?: WebSocket): void {
		const phones = phoneList(
			this.ctx
				.getWebSockets('guest')
				.filter((socket) => socket !== leaving && socket.readyState === WebSocket.OPEN)
				.map((socket) => {
					const attachment = socket.deserializeAttachment() as Attachment | null;
					return { deviceId: attachment?.peer.deviceId, name: attachment?.peer.name, joinedAt: attachment?.joinedAt ?? 0 };
				})
		);
		const text = JSON.stringify({ type: 'phones', phones } satisfies ServerMessage);
		for (const socket of this.ctx.getWebSockets('admin')) {
			if (socket.readyState !== WebSocket.OPEN) continue;
			try {
				socket.send(text);
			} catch {
				// A host screen that went away.
			}
		}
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
		if (route === 'POST /api/gpu/start') {
			await machines.startNow();
			await this.schedule();
		} else if (route === 'POST /api/gpu/stop') await machines.stop('host');
		else if (route === 'DELETE /api/gpu/key') await machines.stop('signed-out');
		const forward = route === 'POST /api/gpu/start' || route === 'POST /api/gpu/stop' ? new Request(new URL('/api/gpu', url), { headers: request.headers }) : request;
		const answer = await (await this.host()).fetch(forward);
		if (!(answer.headers.get('content-type') ?? '').includes('json') || url.pathname === '/api/gpu/offers') return answer;
		const status = (await answer.json()) as Record<string, unknown>;
		const night = await machines.status();
		return Response.json({ ...status, ...night, problem: night.problem ?? status.problem }, { status: answer.status });
	}

	/**
	 * Song prep from the host screen (as box/prep-api.ts):
	 *
	 *   GET  /api/prep/settings          the Audio processing switches (kept in the host's object)
	 *   POST /api/prep/settings          host only: changes them
	 *   POST /api/prep/retry {songId}    host only: tries a failed song again
	 *   POST /api/prep/swap              host only: sends the machine's songs to a fresh machine
	 */
	private async prepRequest(request: Request, url: URL, secretHash: string): Promise<Response> {
		const host = await this.host();
		if (url.pathname === '/api/prep/settings' && request.method === 'GET') return Response.json(await host.prepSettings());
		if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
		if (!(await this.isHost(request, secretHash))) return Response.json({ error: 'host-only' }, { status: 403 });
		if (url.pathname === '/api/prep/settings') {
			const settings = await host.changePrepSettings(await request.json().catch(() => null));
			return settings ? Response.json(settings) : new Response('Bad settings', { status: 400 });
		}
		const prep = await this.prep();
		if (url.pathname === '/api/prep/retry') {
			const { songId } = (await request.json().catch(() => ({}))) as { songId?: unknown };
			if (typeof songId !== 'string' || !prep.retry(songId)) return new Response('Nothing to retry', { status: 409 });
			await this.changeProblems((list) => clearProblems(list, { songId }));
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
			problems: () => this.loadProblems(),
			log: this.roomLog(),
			secrets: async () => {
				const room = await this.load();
				const { key } = await (await this.host()).gpuForRoom();
				return [key ?? '', room.join.url ?? '', room.join.code ?? '', room.code];
			}
		});
	}

	/** The room's log (src/room-log.ts), also written to the Worker's own logs. */
	private roomLog(): RoomLog {
		return new RoomLog(this.ctx.storage.sql);
	}

	private note(area: string, message: string, detail?: unknown): void {
		console.log(`[${area} ${this.room?.join.code ?? ''}] ${message}`, detail === undefined ? '' : JSON.stringify(detail));
		this.roomLog().add('info', area, message, detail);
	}

	/**
	 * The host screen's alerts (src/lib/ui/AlertsMenu.svelte), as box/help-api.ts:
	 *
	 *   POST /api/problems {action: 'retry', id}     tries again: a song problem gets its song
	 *        prepared again (every song, for a shared cause like no GPU machine); others clear
	 *   POST /api/problems {action: 'dismiss', id}   hides a warning or a note
	 *   POST /api/problems {action: 'retry-failed'}  tries every failed song again
	 */
	private async problemsRequest(request: Request, secretHash: string): Promise<Response> {
		if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
		if (!(await this.isHost(request, secretHash))) return Response.json({ error: 'host-only' }, { status: 403 });
		const { action, id } = (await request.json().catch(() => ({}))) as { action?: unknown; id?: unknown };
		const list = await this.loadProblems();
		if (action === 'dismiss') {
			const problem = list.find((item) => item.id === id);
			if (!problem || describeProblem(problem.code).severity === 'error') return Response.json({ error: 'not-dismissable' }, { status: 409 });
			await this.changeProblems((all) => clearProblems(all, { id: problem.id }));
			return Response.json({ ok: true });
		}
		const targets = action === 'retry' && typeof id === 'string' ? problemsToRetry(list, id) : action === 'retry-failed' ? list.filter((item) => item.songId) : null;
		if (!targets) return Response.json({ error: 'bad-request' }, { status: 400 });
		const prep = await this.prep();
		for (const problem of targets) if (problem.songId) prep.retry(problem.songId);
		const ids = new Set(targets.map((problem) => problem.id));
		await this.changeProblems((all) => all.filter((problem) => !ids.has(problem.id)));
		await this.schedule();
		return Response.json({ ok: true });
	}

	/**
	 * A rented machine connecting out to the room (processor/src/tunnel.rs). Its token, made when
	 * it was rented, must match one of tonight's machines; an older socket of the same machine is
	 * closed.
	 */
	private async machineSocket(request: Request): Promise<Response> {
		if (request.headers.get('upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
		const token = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(request.headers.get('authorization') ?? '')?.[1];
		const machine = token ? await (await this.machines()).machineForToken(await hashSecret(token)) : null;
		if (!machine) return new Response('Not one of tonight\'s machines', { status: 403 });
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
			const prep = await RoomPrep.open({
				storage: this.ctx.storage,
				files: this.files(),
				machines,
				settings: async () => (await this.host()).prepSettings(),
				videoMode: () => this.room?.display.video ?? false,
				onChange: (songs) => {
					this.broadcast({ type: 'prep', songs });
					this.ctx.waitUntil(this.followPrep());
				},
				onFailed: (song, code, detail, cause) =>
					this.ctx.waitUntil(this.report(code, { songId: song.id, subject: song.title, detail, ...(isGpuProblem(cause) ? { cause } : {}) })),
				onPlayable: (songId, seconds) =>
					this.ctx.waitUntil(
						(async () => {
							await this.changeProblems((list) => clearProblems(list, { songId }));
							const room = await this.load();
							const next = withRecordingLength(room, songId, seconds);
							if (next !== room) {
								await this.save(next);
								this.announce(next);
							}
						})()
					),
				log: (message, detail) => this.note('prep', message, detail)
			});
			this.prepNow = prep;
			return prep;
		})();
		return this.preparing;
	}

	/** Forgets what this wake knew of song prep (a new night starts). */
	private forgetSongPrep(): void {
		this.links.clear();
		this.machinesNow = null;
		this.preparing = null;
		this.prepNow = null;
		this.filesNow = null;
		this.problems = null;
	}

	/**
	 * After any change to the room or to prep: prepare what tonight needs, and hold the song on
	 * stage until it can play (src/lib/core/prep/prep.ts), as the desktop room server did.
	 */
	private async followPrep(): Promise<void> {
		const prep = await this.prep();
		const room = await this.load();
		const tonight = songsToPrepare(room).filter((song) => !isDemoSong(song.id));
		prep.want(tonight);
		const freed = prep.free(new Set(tonight.map((song) => song.id)), songFilesLimit(this.env));
		if (freed.length) console.log('[prep] freed room storage', JSON.stringify(freed));
		const next = applyPrepToPlayback(room, (songId) => isDemoSong(songId) || prep.isPlayable(songId), Date.now());
		if (next !== room) {
			await this.save(next);
			this.announce(next);
		}
		const now = next.nowPlaying;
		const slow = now ? slowSongOnStage(next, prep.status(now.song.id), Date.now()) : null;
		const told = (await this.loadProblems()).some((problem) => problem.code === 'prep-slow');
		if (slow && !told) await this.report('prep-slow', { songId: slow.song.id, subject: slow.song.title });
		if (!slow && told) await this.changeProblems((list) => clearProblems(list, { code: 'prep-slow' }));
		if (prep.busy) await this.schedule();
	}

	private async loadProblems(): Promise<Problem[]> {
		this.problems ??= (await this.ctx.storage.get<Problem[]>('problems')) ?? [];
		return this.problems;
	}

	private async report(code: ProblemCode, extra: Partial<Problem> = {}): Promise<void> {
		const problem: Problem = { id: crypto.randomUUID(), code, at: Date.now(), ...extra };
		this.roomLog().problem(problem, 'room');
		await this.changeProblems((list) => addProblem(list, problem));
	}

	/** Changes the night's problems and sends each screen the ones it may see. */
	private async changeProblems(change: (list: Problem[]) => Problem[]): Promise<void> {
		const before = await this.loadProblems();
		const next = change(before);
		if (next === before || (next.length === before.length && next.every((p, i) => p === before[i]))) return;
		this.problems = next;
		await this.ctx.storage.put('problems', next);
		for (const socket of this.ctx.getWebSockets('screen')) {
			const role = (socket.deserializeAttachment() as Attachment | null)?.peer.role;
			if (!role || socket.readyState !== WebSocket.OPEN) continue;
			try {
				socket.send(JSON.stringify({ type: 'problems', problems: forAudience(next, role) } satisfies ServerMessage));
			} catch {
				// Gone.
			}
		}
	}

	/** Song suggestions for this room, made once per wake. */
	private suggestions(): Promise<Suggestions> {
		this.suggesting ??= (async () => {
			const stored = (await (await this.host()).suggestions()) as SuggestStored;
			await this.loadLibrary();
			return new Suggestions({
				stored,
				save: async (what, value) => (await this.host()).saveSuggestions(what, value),
				watchers: this.watchers,
				library: () => this.library ?? emptyLibrary(),
				room: () => this.room ?? emptyRoom(''),
				catalog,
				isPrepared: this.prepared,
				// Songs' melodies and parts come with song files, in a later step.
				readMelody: async () => null,
				prepareChanged: () => {},
				prepareNow: () => {},
				duetRanges: async () => null,
				publish: (message) => this.broadcast(message)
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
		if (!(await this.isOpen())) return;
		const now = Date.now();
		const room = await this.load();
		// Tonight's machines: failsafes and machines still starting; and songs still to prepare.
		const machines = await this.machines();
		await machines.tick();
		await this.followPrep();
		await this.changeLibrary(updateRecap(await this.loadLibrary(), room, now));
		const hostScreens = this.ctx.getWebSockets('admin').length + this.ctx.getWebSockets('stage').length;
		if (hostScreens) return this.seen();
		const seenAt = (await this.ctx.storage.get<number>('hostSeenAt')) ?? 0;
		if (roomExpired(seenAt, now)) {
			await machines.stop('closing');
			await machines.cleanUp();
			for (const socket of this.ctx.getWebSockets()) socket.close(1001, 'room closed');
			await this.ctx.storage.deleteAll();
			this.room = null;
			this.library = null;
			this.cheers = null;
			this.suggesting = null;
			this.forgetSongPrep();
			return;
		}
		await this.schedule();
	}

	private async load(): Promise<RoomState> {
		this.room ??= (await this.ctx.storage.get<RoomState>('room')) ?? null;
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

	private async loadLibrary(): Promise<Library> {
		// RPC results lose readonly tuples in their type; the value is the Library the host keeps.
		this.library ??= (await (await this.host()).library()) as unknown as Library;
		return this.library;
	}

	/** Keeps a changed library in the host's object and sends it to every screen. */
	private async changeLibrary(next: Library): Promise<void> {
		if (next === this.library) return;
		this.library = next;
		await (await this.host()).saveLibrary(next);
		this.broadcast(this.libraryMessage(next));
	}

	private async loadCheers(): Promise<Record<string, number>> {
		this.cheers ??= (await this.ctx.storage.get<Record<string, number>>('cheers')) ?? {};
		return this.cheers;
	}

	private async saveCheers(cheers: Record<string, number>): Promise<void> {
		this.cheers = cheers;
		await this.ctx.storage.put('cheers', cheers);
	}

	/** The library for the screens, with album art where it is known. Unknown art is looked up, and screens hear again once it is. */
	private libraryMessage(library: Library): ServerMessage {
		const view = libraryView(library, this.prepared);
		const missing: Song[] = [];
		const withArt = (song: Song): Song => {
			const art = this.art.get(song.id);
			if (art) return { ...song, art };
			if (art === undefined) missing.push(song);
			return song;
		};
		for (const favorite of view.favorites) favorite.song = withArt(favorite.song);
		for (const night of view.nights) for (const sung of night.sung) sung.song = withArt(sung.song);
		if (missing.length) this.ctx.waitUntil(this.lookUpArt(missing));
		return { type: 'library', library: view };
	}

	private async lookUpArt(songs: Song[]): Promise<void> {
		for (const song of songs) this.art.set(song.id, null);
		let found = false;
		for (const song of songs) {
			try {
				const art = (await catalog.get(song.id))?.art ?? null;
				this.art.set(song.id, art);
				found ||= !!art;
			} catch {
				this.art.delete(song.id);
			}
		}
		if (found && this.library) this.broadcast(this.libraryMessage(this.library));
	}

	/** Sends the room to every screen, so counts stay right. `leaving` is a socket on its way out. */
	private announce(room: RoomState, leaving?: WebSocket): void {
		this.broadcast({ type: 'state', state: room, listeners: this.listeners(leaving), serverTime: Date.now() }, leaving);
	}

	private broadcast(message: ServerMessage, except?: WebSocket): void {
		const text = JSON.stringify(message);
		for (const socket of this.ctx.getWebSockets('screen')) {
			if (socket === except || socket.readyState !== WebSocket.OPEN) continue;
			try {
				socket.send(text);
			} catch {
				// A phone that went away between the check and the send.
			}
		}
	}

	/** Phones connected as guests; the stage and host screens are not counted. */
	private listeners(leaving?: WebSocket): number {
		return this.ctx.getWebSockets('guest').filter((socket) => socket !== leaving && socket.readyState === WebSocket.OPEN).length;
	}

	/** Names of the phones in the room now, for Roulette and Teams. */
	private present(): string[] {
		const names = this.ctx
			.getWebSockets('guest')
			.map((socket) => (socket.deserializeAttachment() as Attachment | null)?.peer.name)
			.filter((name): name is string => !!name);
		return [...new Set(names)];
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
		const latest = this.library?.nights[0];
		if (room && latest && !this.library?.recap && this.library?.recapped !== latest.id && !room.nowPlaying && room.queue.length === 0) {
			at = Math.min(at, Math.max(Date.now(), latest.lastAt + AUTO_RECAP_MS));
		}
		// Every 30 s while a machine is up or starting, or songs are still being prepared.
		const working = (this.machinesNow && (await this.machinesNow.active())) || this.prepNow?.busy;
		if (working) at = Math.min(at, Date.now() + MACHINE_TICK_MS);
		await this.ctx.storage.setAlarm(at);
	}
}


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
