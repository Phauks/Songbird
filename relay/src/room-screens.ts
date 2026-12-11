/**
 * The room's screen sockets (src/room.ts): who each one is, sending to them, the guest count and
 * names, and the host's list of phones. Sockets use the WebSocket Hibernation API, so what a socket
 * needs to keep is in its attachment, and every list is read again from the object's sockets.
 *
 * Each screen socket is tagged `screen`, then `stage`, `admin` or `guest`. The host can take a
 * phone out of the room (`removeGuest`): its sockets close, and a blocked phone's device id is
 * kept until the room ends, so it cannot come back (rules in src/lib/core/room/phones.ts).
 */
import type { Peer } from '../../src/lib/core/room/hub.ts';
import { phoneList, withBlocked } from '../../src/lib/core/room/phones.ts';
import type { Role, ServerMessage } from '../../src/lib/core/room/protocol.ts';
import { largestStageDelay, sameSinger, type RoomState } from '../../src/lib/core/room/queue.ts';
import type { OutputInfo } from '../../src/lib/core/screens/outputs.ts';
import type { ScreenInfo } from '../../src/lib/core/screens/screens.ts';
import type { Socket, SuggestWatch, SuggestWatchers } from './suggestions.ts';

/** What a screen's socket keeps through hibernation: who it is, and the suggestions it looks at. */
export interface Attachment {
	peer: Peer;
	watch?: SuggestWatch;
	/** When this socket opened (server ms), for the host's phone list. */
	joinedAt?: number;
	/** A Soundstage opened by a screen added by its code (src/screens.ts): that screen's id. */
	screen?: string;
	/** A Soundstage's or host screen's own output delay in seconds, as it last sent it (RoomState.stageDelay). */
	delay?: number;
	/** Whether this Soundstage or host screen plays the song (src/lib/core/screens/outputs.ts). */
	sound?: boolean;
	/** A guest device signed in to an account (src/sign-in.ts): that account's host object name. */
	account?: string;
	/** A Soundstage or host screen opened with the host key: a name from its browser, for the Screens card. */
	name?: string;
}

/** What a sound output brings when its socket is taken in. */
export interface OutputStart {
	sound: boolean;
	name?: string;
}

/** The parts of the Durable Object's state the screens need. */
export interface ScreenSockets {
	getWebSockets(tag?: string): WebSocket[];
	acceptWebSocket(ws: WebSocket, tags?: string[]): void;
	storage: Pick<DurableObjectStorage, 'get' | 'put'>;
}

export class RoomScreens {
	constructor(private readonly ctx: ScreenSockets) {}

	/**
	 * Takes a screen's socket into the room. A Soundstage on a screen added by its code is tagged
	 * `by-code` and `scr:<id>` as well.
	 */
	accept(socket: WebSocket, peer: Peer, screen?: string, output?: OutputStart, account?: string): void {
		this.ctx.acceptWebSocket(socket, screen ? ['screen', peer.role, 'by-code', `scr:${screen}`] : ['screen', peer.role]);
		socket.serializeAttachment({ peer, joinedAt: Date.now(), ...(screen ? { screen } : {}), ...(output ?? {}), ...(account ? { account } : {}) } satisfies Attachment);
		if (output) send(socket, JSON.stringify({ type: 'output', sound: output.sound } satisfies ServerMessage));
	}

	/**
	 * Whether a socket is the host's own (the host screen, or a Soundstage opened with the host
	 * key), which keeps the night going. A screen added by its code does not: a TV left on would
	 * otherwise keep the room open for ever.
	 */
	byHost(ws: WebSocket): boolean {
		const attachment = ws.deserializeAttachment() as Attachment | null;
		return !!attachment && attachment.peer.role !== 'guest' && !attachment.screen;
	}

	/**
	 * Keeps a Soundstage's own output delay and gives the one the room keeps: the largest of the
	 * open Soundstages' (largestStageDelay), so several screens are heard together.
	 */
	stageDelay(ws: WebSocket, seconds: number): number {
		const attachment = ws.deserializeAttachment() as Attachment | null;
		if (attachment) ws.serializeAttachment({ ...attachment, delay: seconds } satisfies Attachment);
		return this.largestStageDelay();
	}

	/**
	 * The largest output delay of the Soundstages and host screens that play the song now; `except`
	 * is one closing now. One that is off plays nothing, so it holds nobody back.
	 */
	largestStageDelay(except?: WebSocket): number {
		const delays = this.outputSockets()
			.filter((socket) => socket !== except)
			.map((socket) => socket.deserializeAttachment() as Attachment | null)
			.filter((attachment) => attachment?.sound)
			.map((attachment) => attachment?.delay ?? 0);
		return largestStageDelay(delays);
	}

	/**
	 * Turns the song on or off on every socket of one output: a screen added by its code (its screen
	 * id) or a Soundstage or host screen opened with the host key (its output id). Each is told.
	 */
	setSound(id: string, on: boolean): void {
		const text = JSON.stringify({ type: 'output', sound: on } satisfies ServerMessage);
		for (const socket of this.outputSockets()) {
			const attachment = socket.deserializeAttachment() as Attachment | null;
			if (!attachment || (attachment.screen ? attachment.screen !== id : attachment.peer.output !== id)) continue;
			socket.serializeAttachment({ ...attachment, sound: on } satisfies Attachment);
			send(socket, text);
		}
	}

	/**
	 * The sound outputs for the host's Screens card: the remembered screens added by their code, then
	 * every Soundstage and host screen open now with the host key. A delay is listed only while the
	 * output plays.
	 */
	outputs(remembered: readonly ScreenInfo[]): OutputInfo[] {
		const open = this.outputSockets()
			.filter((socket) => socket.readyState === WebSocket.OPEN)
			.map((socket) => socket.deserializeAttachment() as Attachment | null)
			.filter((attachment): attachment is Attachment => !!attachment);
		const delayOf = (sockets: Attachment[]) => {
			const playing = sockets.filter((a) => a.sound && a.delay !== undefined);
			return playing.length ? { delay: Math.max(...playing.map((a) => a.delay ?? 0)) } : {};
		};
		const screens: OutputInfo[] = remembered.map((screen) => {
			const sockets = open.filter((a) => a.screen === screen.id);
			return { id: screen.id, kind: 'screen', name: screen.name, online: sockets.length > 0, sound: screen.sound !== false, ...delayOf(sockets) };
		});
		const byId = new Map<string, Attachment[]>();
		for (const attachment of open) {
			const id = attachment.peer.output;
			if (attachment.screen || !id) continue;
			byId.set(id, [...(byId.get(id) ?? []), attachment]);
		}
		const others: OutputInfo[] = [...byId].map(([id, sockets]) => ({
			id,
			kind: sockets[0].peer.role === 'admin' ? 'host' : 'stage',
			name: sockets[0].name ?? '',
			online: true,
			sound: sockets.some((a) => a.sound),
			...delayOf(sockets)
		}));
		return [...screens, ...others];
	}

	private outputSockets(): WebSocket[] {
		return [...this.ctx.getWebSockets('stage'), ...this.ctx.getWebSockets('admin')];
	}

	/** Who a socket is, or undefined for a socket that is not a screen. */
	peer(ws: WebSocket): Peer | undefined {
		return (ws.deserializeAttachment() as Attachment | null)?.peer;
	}

	/** Sends one message to every screen. `except` is a socket that does not need it. */
	broadcast(message: ServerMessage, except?: WebSocket): void {
		const text = JSON.stringify(message);
		for (const socket of this.open('screen')) if (socket !== except) send(socket, text);
	}

	/** Sends each screen its own message by its role (null: nothing for that role). */
	sendByRole(messageFor: (role: Role) => ServerMessage | null): void {
		for (const socket of this.open('screen')) {
			const role = this.peer(socket)?.role;
			const message = role ? messageFor(role) : null;
			if (message) send(socket, JSON.stringify(message));
		}
	}

	/** Sends the room to every screen, so counts stay right. `leaving` is a socket on its way out. */
	announce(room: RoomState, leaving?: WebSocket): void {
		this.broadcast({ type: 'state', state: room, listeners: this.listeners(leaving), serverTime: Date.now() }, leaving);
	}

	/** Phones connected as guests; the stage and host screens are not counted. */
	listeners(leaving?: WebSocket): number {
		return this.open('guest').filter((socket) => socket !== leaving).length;
	}

	/** Names of the phones in the room now, for Roulette and Teams. */
	present(): string[] {
		const names = this.ctx
			.getWebSockets('guest')
			.map((socket) => this.peer(socket)?.name)
			.filter((name): name is string => !!name);
		return [...new Set(names)];
	}

	/**
	 * The accounts of the signed-in guest devices in the room now whose guest name is one of
	 * `singers`, each once. A name two devices share counts for both.
	 */
	accountsOf(singers: readonly string[]): string[] {
		const accounts = this.ctx.getWebSockets('guest').flatMap((socket) => {
			const attachment = socket.deserializeAttachment() as Attachment | null;
			const name = attachment?.peer.name;
			return attachment?.account && name && singers.some((singer) => sameSinger(singer, name)) ? [attachment.account] : [];
		});
		return [...new Set(accounts)];
	}

	/** How many host screens (host page and Soundstage) are connected. */
	hostScreens(): number {
		return this.ctx.getWebSockets('admin').length + this.ctx.getWebSockets('stage').length - this.ctx.getWebSockets('by-code').length;
	}

	/** The phone list, to the host's screens only. `leaving` is a socket on its way out. */
	sendPhones(leaving?: WebSocket): void {
		const phones = phoneList(
			this.open('guest')
				.filter((socket) => socket !== leaving)
				.map((socket) => {
					const attachment = socket.deserializeAttachment() as Attachment | null;
					return { deviceId: attachment?.peer.deviceId, name: attachment?.peer.name, joinedAt: attachment?.joinedAt ?? 0 };
				})
		);
		const text = JSON.stringify({ type: 'phones', phones } satisfies ServerMessage);
		for (const socket of this.open('admin')) send(socket, text);
	}

	/** Closes every socket of one phone, telling it why; a blocked phone stays out until the room ends. */
	async removePhone(deviceId: string, block: boolean): Promise<void> {
		if (block) await this.ctx.storage.put('blocked', withBlocked(await this.blocked(), deviceId));
		const text = JSON.stringify({ type: 'removed', blocked: block } satisfies ServerMessage);
		for (const socket of this.ctx.getWebSockets('guest')) {
			if (this.peer(socket)?.deviceId !== deviceId) continue;
			try {
				socket.send(text);
				socket.close(4001, block ? 'blocked' : 'removed');
			} catch {
				// Already gone.
			}
		}
		this.sendPhones();
	}

	/** Device ids of the phones the host blocked. */
	async blocked(): Promise<string[]> {
		return (await this.ctx.storage.get<string[]>('blocked')) ?? [];
	}

	/** Which sockets look at suggestions, kept on each socket so it lasts while the object sleeps. */
	readonly watchers: SuggestWatchers = {
		get: (ws) => ((ws as WebSocket).deserializeAttachment() as Attachment | null)?.watch,
		set: (ws, watch) => {
			const socket = ws as WebSocket;
			socket.serializeAttachment({ ...(socket.deserializeAttachment() as Attachment), watch } satisfies Attachment);
		},
		delete: (ws) => {
			const socket = ws as WebSocket;
			const attachment = socket.deserializeAttachment() as Attachment | null;
			if (attachment?.watch) socket.serializeAttachment({ ...attachment, watch: undefined } satisfies Attachment);
		},
		all: () =>
			this.open('screen').flatMap((socket) => {
				const watch = (socket.deserializeAttachment() as Attachment | null)?.watch;
				return watch ? [[socket, watch] as [Socket, SuggestWatch]] : [];
			})
	};

	private open(tag: string): WebSocket[] {
		return this.ctx.getWebSockets(tag).filter((socket) => socket.readyState === WebSocket.OPEN);
	}
}

function send(socket: WebSocket, text: string): void {
	try {
		socket.send(text);
	} catch {
		// A screen that went away between the check and the send.
	}
}
