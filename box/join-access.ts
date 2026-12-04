/**
 * How guests join: the Wi-Fi address, and "Let guests join from anywhere" through the
 * RemoteAccess port (box/remote-access.ts). Keeps the tunnel up, also after a crash
 * (src/lib/core/errors/recovery.ts), and answers POST /api/remote from the admin screen.
 */
import { networkInterfaces } from 'node:os';
import { isFixedAddress, onFixedAddress } from '../src/lib/core/joining/install.ts';
import { classifyToolFailure } from '../src/lib/core/errors/problems.ts';
import type { Place } from '../src/lib/core/prep/placement.ts';
import type { RemoteAccess } from '../src/lib/core/ports.ts';
import { afterTunnelTry, newTunnelWatch, tunnelStep, tunnelWantedAtStart } from '../src/lib/core/errors/recovery.ts';
import { errorText, hostOnly, type Handler } from './config.ts';
import type { LiveRoom } from './live-room.ts';

export interface JoinOptions {
	/** The named tunnel's hostname, when the host set one up (box/remote-access.ts). */
	fixedHost?: string | null;
	/** The relay's hostname (box/relay-access.ts): also one address every night. */
	relayHost?: string | null;
	/** Which way is in use, which one Songbird would rather use, and tonight's relay code. */
	describe?: () => { via: Place<'remote'> | null; preferred: Place<'remote'> | null; code: string | null };
	/** "Make a new code" on the relay. */
	newCode?: () => Promise<void>;
}

export class JoinAccess {
	private watch: ReturnType<typeof newTunnelWatch>;
	private busy = false;
	private port = 0;

	private readonly fixedHost: string | null;
	private readonly relayHost: string | null;

	constructor(
		private readonly live: LiveRoom,
		private readonly remote: RemoteAccess,
		private readonly isHost: (request: Request) => boolean,
		private readonly options: JoinOptions = {}
	) {
		this.fixedHost = options.fixedHost ?? null;
		this.relayHost = options.relayHost ?? null;
		// With a named tunnel it opens at start, so home screen icons find the room (src/lib/core/joining/install.ts).
		const wanted = tunnelWantedAtStart(live.room.join.remote !== null, this.fixedHost !== null);
		this.watch = newTunnelWatch(wanted, live.room.join.remote);
	}

	/** Once the server listens: its port, for the addresses and the tunnel. */
	listen(port: number) {
		this.port = port;
	}

	/** The tunnel's address while it is open. */
	current(): string | null {
		return this.remote.current();
	}

	/** Whether the host wants it on (for Help: "reconnecting" while it is down). */
	get wanted(): boolean {
		return this.watch.wanted;
	}

	close(): Promise<void> {
		return this.remote.close();
	}

	/** Puts the room's join addresses right and tells the screens. */
	updateJoin() {
		const remote = this.remote.current();
		const fixed = isFixedAddress(remote, this.fixedHost) || isFixedAddress(remote, this.relayHost);
		const about = this.options.describe?.() ?? { via: null, preferred: null, code: null };
		const join = { local: this.lanAddresses()[0] ?? null, remote, fixed, ...about, via: remote ? about.via : null, code: remote && about.via === 'relay' ? about.code : null };
		this.live.set({ ...this.live.room, join });
	}

	/**
	 * Whether this request came in on a fixed address: the named tunnel's or the relay's
	 * (src/lib/core/joining/install.ts). The relay sets X-Forwarded-Host on what it passes on.
	 */
	installable(request: Request): boolean {
		const page = {
			host: request.headers.get('host'),
			forwardedHost: request.headers.get('x-forwarded-host'),
			viaTunnel: request.headers.has('cf-ray')
		};
		const current = this.remote.current();
		return onFixedAddress(page, this.fixedHost, isFixedAddress(current, this.fixedHost)) || onFixedAddress({ ...page, viaTunnel: false }, this.relayHost, false);
	}

	/** "Try again" on a tunnel problem. */
	retry() {
		this.watch = { ...newTunnelWatch(true, this.watch.lastUrl) };
		void this.check();
	}

	/** Reopens "join from anywhere" if cloudflared stopped while it was on, or after a crash. */
	async check() {
		if (this.busy || tunnelStep(this.watch, this.remote.current(), Date.now()) !== 'reopen') return;
		this.busy = true;
		let result: { publicUrl: string } | { error: unknown };
		try {
			result = await this.remote.open(this.localUrl());
		} catch (error) {
			result = { error };
		}
		this.busy = false;
		// The host may have turned it off while this try was running.
		if (!this.watch.wanted) return void (await this.remote.close());
		const next = afterTunnelTry(this.watch, result, Date.now());
		this.watch = next.watch;
		if (next.tell === 'tunnel-failed') {
			const detail = 'error' in result ? errorText(result.error) : undefined;
			this.live.report('tunnel-failed', 'tunnel', { detail });
		} else if (next.tell) {
			this.live.clearProblems({ code: 'tunnel-failed' });
			this.live.report(next.tell, 'tunnel', { subject: 'Join from anywhere', detail: `Reopened at ${'publicUrl' in result ? result.publicUrl : ''}` });
		}
		this.updateJoin();
	}

	/**
	 * POST /api/remote {on}: the admin's "Let guests join from anywhere" switch. With `again` it
	 * starts over from the first way in the host's order ("Try the relay again"); with `newCode`
	 * the relay forgets tonight's code first ("Make a new code").
	 */
	readonly handle: Handler = async (request, url) => {
		if (url.pathname !== '/api/remote' || request.method !== 'POST') return null;
		if (!this.isHost(request)) return hostOnly();
		const { on, again, newCode } = (await request.json().catch(() => ({}))) as { on?: boolean; again?: boolean; newCode?: boolean };
		try {
			if (on && (again || newCode)) await this.remote.close();
			if (on && newCode) await this.options.newCode?.();
			if (on) {
				const { publicUrl } = await this.remote.open(this.localUrl());
				this.watch = newTunnelWatch(true, publicUrl);
			} else {
				this.watch = newTunnelWatch(false);
				await this.remote.close();
			}
			this.live.clearProblems({ code: 'tunnel-failed' });
		} catch (error) {
			const detail = errorText(error);
			const code = classifyToolFailure('cloudflared', 1, detail);
			this.live.report(code, 'tunnel', { detail });
			this.watch = newTunnelWatch(false);
			return Response.json({ error: detail, code }, { status: 502 });
		}
		this.updateJoin();
		return Response.json({ remote: this.remote.current() });
	};

	private localUrl() {
		return `http://localhost:${this.port}`;
	}

	private lanAddresses(): string[] {
		return Object.values(networkInterfaces())
			.flat()
			.filter((net) => net && net.family === 'IPv4' && !net.internal)
			.map((net) => `http://${net!.address}:${this.port}`);
	}
}
