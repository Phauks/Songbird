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
 * Not here yet (later steps of the plan): song prep on the rented GPU, song files, photos and
 * pictures. Their requests get "not found" for now.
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

/** Nothing is prepared in the relay yet (song prep moves here in plan step 4). */
const notPrepared = (_song: Song) => false;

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
		await this.ctx.storage.put({ secretHash: await hashSecret(secret), hostSeenAt: Date.now(), room, host });
		this.room = room;
		this.library = null;
		this.cheers = null;
		this.suggesting = null;
		await this.schedule();
		return true;
	}

	/** Whether phones can join: claimed and not over. */
	async isOpen(): Promise<boolean> {
		return (await this.ctx.storage.get<string>('secretHash')) !== undefined;
	}

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const secretHash = await this.ctx.storage.get<string>('secretHash');
		if (!secretHash) return new Response('This room has closed.', { status: 404, headers: { 'x-relay': 'gone' } });
		if (url.pathname === '/api/socket') return this.openSocket(request, url, secretHash);
		if (url.pathname === '/api/gpu' || url.pathname.startsWith('/api/gpu/')) return this.gpu(request, secretHash);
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
		socket.send(JSON.stringify({ type: 'problems', problems: [] } satisfies ServerMessage));
		socket.send(JSON.stringify(this.libraryMessage(library)));
		socket.send(JSON.stringify({ type: 'prep', songs: [] } satisfies ServerMessage));
		socket.send(JSON.stringify((await this.suggestions()).flags()));
		// Everyone hears the new guest count; the new screen gets the room with it.
		this.announce(room);
		this.sendPhones();
		return new Response(null, { status: 101, webSocket: pair[0] });
	}

	async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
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
			roulette: () => ({ songs: rouletteSongs(library, notPrepared, room.party), present: this.present(), random: Math.random }),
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
		if (peer.role !== 'guest' && result.state) await this.seen();
		else if (result.state) await this.schedule();
	}

	async webSocketClose(ws: WebSocket): Promise<void> {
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

	/** The host's rented GPU account, kept in the host's own object (src/gpu.ts). Host only: it spends their money. */
	private async gpu(request: Request, secretHash: string): Promise<Response> {
		const given = request.headers.get('x-songbird-key') ?? '';
		if (!given || !sameHash(await hashSecret(given), secretHash)) return Response.json({ error: 'host-only' }, { status: 403 });
		const host = await this.ctx.storage.get<string>('host');
		if (!host) return Response.json({ error: 'no-host' }, { status: 404 });
		return this.env.HOSTS.get(this.env.HOSTS.idFromName(host)).fetch(request);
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
				isPrepared: notPrepared,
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
		await this.changeLibrary(updateRecap(await this.loadLibrary(), room, now));
		const hostScreens = this.ctx.getWebSockets('admin').length + this.ctx.getWebSockets('stage').length;
		if (hostScreens) return this.seen();
		const seenAt = (await this.ctx.storage.get<number>('hostSeenAt')) ?? 0;
		if (roomExpired(seenAt, now)) {
			for (const socket of this.ctx.getWebSockets()) socket.close(1001, 'room closed');
			await this.ctx.storage.deleteAll();
			this.room = null;
			this.library = null;
			this.cheers = null;
			this.suggesting = null;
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
		const view = libraryView(library, notPrepared);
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
		await this.ctx.storage.setAlarm(at);
	}
}

