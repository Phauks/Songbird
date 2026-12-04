/**
 * How guests join: every phone comes in through the Songbird relay (Trevor, 2026-12-04: "I don't
 * want a wi-fi only room, let's just have it all go through the durable object"), behind the
 * RemoteAccess port (box/relay-access.ts). The room server opens it at start and keeps it open,
 * also after a dropped connection or a crash (`relayStep` in src/lib/core/errors/recovery.ts),
 * and answers POST /api/remote from the admin screen.
 */
import { afterRelayTry, newRelayWatch, relayStep, type RelayWatch } from '../src/lib/core/errors/recovery.ts';
import { onRelay, relayInstallable } from '../src/lib/core/joining/install.ts';
import type { RemoteAccess } from '../src/lib/core/ports.ts';
import { errorText, hostOnly, type Handler } from './config.ts';
import type { LiveRoom } from './live-room.ts';

export interface JoinOptions {
	/** The relay's address, such as https://songbird.trevorgoldsmith.dev. */
	relayUrl: string;
	/** Tonight's code on the relay, while there is one. */
	code: () => string | null;
	/** "Make a new code": the relay forgets tonight's code, so the next open gets a fresh one. */
	newCode: () => Promise<void>;
}

export class JoinAccess {
	private watch: RelayWatch;
	private busy = false;
	private port = 0;
	/** Open at least once since this server started: a later reopen or new code is news for the host. */
	private wasOpen = false;

	constructor(
		private readonly live: LiveRoom,
		private readonly remote: RemoteAccess,
		private readonly isHost: (request: Request) => boolean,
		private readonly options: JoinOptions
	) {
		this.watch = newRelayWatch(live.room.join.url);
	}

	/** Once the server listens: its port, which the relay's requests are replayed against. */
	listen(port: number) {
		this.port = port;
	}

	/** The join address while the room is open on the relay. */
	current(): string | null {
		return this.remote.current();
	}

	close(): Promise<void> {
		return this.remote.close();
	}

	/** Puts the room's join address right and tells the screens. */
	updateJoin() {
		const url = this.remote.current();
		const join = { url, code: url ? this.options.code() : null, installable: url !== null && relayInstallable(this.options.relayUrl) };
		this.live.set({ ...this.live.room, join });
	}

	/** Whether this request came through the relay, where phones may keep Songbird on their home screen. */
	installable(request: Request): boolean {
		return onRelay(request.headers.get('x-forwarded-host'), this.options.relayUrl);
	}

	/** "Try again" on a relay problem: connect now instead of after the wait. */
	retry() {
		this.watch = { ...this.watch, nextTryAt: 0 };
		void this.check();
	}

	/** Opens the room on the relay when it is not open and the wait since the last try has passed. */
	async check() {
		if (this.busy || relayStep(this.watch, this.remote.current(), Date.now()) !== 'reopen') return;
		this.busy = true;
		let result: { publicUrl: string } | { error: unknown };
		try {
			result = await this.remote.open(this.localUrl());
		} catch (error) {
			result = { error };
		}
		this.busy = false;
		const next = afterRelayTry(this.watch, result, Date.now());
		this.watch = next.watch;
		if (next.tell === 'relay-failed') {
			const detail = 'error' in result ? errorText(result.error) : undefined;
			this.live.report('relay-failed', 'relay', { detail });
		} else if ('publicUrl' in result) {
			this.live.clearProblems({ code: 'relay-failed' });
			// The first open after a start is not news; a reconnect or a new code later on is.
			if (next.tell && this.wasOpen) this.live.report(next.tell, 'relay', { subject: 'Songbird relay', detail: `Open at ${result.publicUrl}` });
			this.wasOpen = true;
		}
		this.updateJoin();
	}

	/**
	 * POST /api/remote from the admin screen: `{again: true}` connects to the relay again now ("Try
	 * again"); `{newCode: true}` drops tonight's code and opens the room with a new one ("Make a
	 * new code").
	 */
	readonly handle: Handler = async (request, url) => {
		if (url.pathname !== '/api/remote' || request.method !== 'POST') return null;
		if (!this.isHost(request)) return hostOnly();
		const { again, newCode } = (await request.json().catch(() => ({}))) as { again?: boolean; newCode?: boolean };
		if (!again && !newCode) return Response.json({ error: 'Nothing to do.', reason: 'unknown-action' }, { status: 400 });
		this.busy = true;
		try {
			await this.remote.close();
			if (newCode) await this.options.newCode();
			const { publicUrl } = await this.remote.open(this.localUrl());
			this.watch = newRelayWatch(publicUrl);
			this.wasOpen = true;
			this.live.clearProblems({ code: 'relay-failed' });
		} catch (error) {
			const detail = errorText(error);
			this.watch = afterRelayTry(this.watch, { error }, Date.now()).watch;
			this.live.report('relay-failed', 'relay', { detail });
			this.updateJoin();
			return Response.json({ error: detail, code: 'relay-failed' }, { status: 502 });
		} finally {
			this.busy = false;
		}
		this.updateJoin();
		return Response.json({ url: this.remote.current() });
	};

	private localUrl() {
		return `http://localhost:${this.port}`;
	}
}
