import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RemoteAccess } from '../src/lib/core/ports.ts';
import { parseTunnelSettings, type NamedTunnelSettings } from '../src/lib/core/joining/remote.ts';

/**
 * RemoteAccess through a Cloudflare Quick Tunnel: runs `cloudflared tunnel --url <local>` and
 * reads the temporary https address it prints. Free and needs no account; the address changes
 * on every start and Cloudflare gives no uptime guarantee
 * (https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/).
 * `cloudflared` is a prebuilt program shipped beside the app, found on PATH or at CLOUDFLARED.
 */
export class QuickTunnel implements RemoteAccess {
	readonly id = 'cloudflare-quick-tunnel';
	readonly name = 'Cloudflare Quick Tunnel';
	#process: ReturnType<typeof Bun.spawn> | null = null;
	#url: string | null = null;

	constructor(private readonly binary = process.env.CLOUDFLARED ?? 'cloudflared') {}

	current(): string | null {
		return this.#url;
	}

	async open(localUrl: string): Promise<{ publicUrl: string }> {
		if (this.#url) return { publicUrl: this.#url };
		const child = Bun.spawn([this.binary, 'tunnel', '--no-autoupdate', '--url', localUrl], {
			stdout: 'ignore',
			stderr: 'pipe'
		});
		this.#process = child;
		const publicUrl = await findUrl(child.stderr as ReadableStream<Uint8Array>, 30_000);
		if (!publicUrl) {
			child.kill();
			this.#process = null;
			throw new Error('The tunnel did not start. Check the internet connection.');
		}
		this.#url = publicUrl;
		child.exited.then(() => {
			if (this.#process === child) {
				this.#process = null;
				this.#url = null;
			}
		});
		return { publicUrl };
	}

	async close(): Promise<void> {
		this.#process?.kill();
		this.#process = null;
		this.#url = null;
	}
}

/**
 * RemoteAccess through a named Cloudflare Tunnel, for real use: a stable address on the host's
 * own domain. Cloudflare's get-started guide lists Quick Tunnels under "development" and needs
 * a Cloudflare account and a domain on Cloudflare for a named tunnel
 * (https://developers.cloudflare.com/tunnel/get-started/). The host creates the tunnel in the
 * dashboard, routes a hostname to http://localhost:<port>, and gives Songbird the token.
 *
 * Runs `cloudflared tunnel --no-autoupdate run` with the token in the TUNNEL_TOKEN environment
 * variable, not on the command line where other programs could read it (run parameters:
 * https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/configure-tunnels/cloudflared-parameters/run-parameters/).
 * cloudflared does not print the hostname, so the tunnel counts as open once this room
 * server answers at https://<hostname>/api/version.
 */
export class NamedTunnel implements RemoteAccess {
	readonly id = 'cloudflare-named-tunnel';
	readonly name = 'Cloudflare Tunnel';
	#process: ReturnType<typeof Bun.spawn> | null = null;
	#url: string | null = null;

	constructor(
		private readonly settings: NamedTunnelSettings,
		private readonly binary = process.env.CLOUDFLARED ?? 'cloudflared',
		private readonly timeoutMs = 30_000
	) {}

	current(): string | null {
		return this.#url;
	}

	async open(): Promise<{ publicUrl: string }> {
		if (this.#url) return { publicUrl: this.#url };
		const child = Bun.spawn([this.binary, 'tunnel', '--no-autoupdate', 'run'], {
			env: { ...process.env, TUNNEL_TOKEN: this.settings.token },
			stdout: 'ignore',
			stderr: 'pipe'
		});
		this.#process = child;
		drain(child.stderr as ReadableStream<Uint8Array>);
		const publicUrl = `https://${this.settings.hostname}`;
		const ready = await answers(publicUrl, this.timeoutMs, child.exited);
		if (!ready) {
			child.kill();
			this.#process = null;
			throw new Error(`The tunnel to ${this.settings.hostname} did not start. Check the token and the hostname's route in Cloudflare.`);
		}
		this.#url = publicUrl;
		child.exited.then(() => {
			if (this.#process === child) {
				this.#process = null;
				this.#url = null;
			}
		});
		return { publicUrl };
	}

	async close(): Promise<void> {
		this.#process?.kill();
		this.#process = null;
		this.#url = null;
	}
}

/**
 * Named-tunnel settings, kept on this computer only: DATA_DIR/remote-access.json
 * ({"hostname": "...", "token": "..."}), or SONGBIRD_TUNNEL_HOSTNAME with SONGBIRD_TUNNEL_TOKEN
 * or SONGBIRD_TUNNEL_TOKEN_FILE. Null when none are set, and the app uses a Quick Tunnel.
 */
export function tunnelSettings(dataDir: string, env = process.env): NamedTunnelSettings | null {
	const file = join(dataDir, 'remote-access.json');
	if (existsSync(file)) {
		try {
			const saved = parseTunnelSettings(JSON.parse(readFileSync(file, 'utf8')));
			if (saved) return saved;
		} catch {
			// A damaged file is ignored, as if it were not there.
		}
	}
	let token = env.SONGBIRD_TUNNEL_TOKEN ?? '';
	if (!token && env.SONGBIRD_TUNNEL_TOKEN_FILE) {
		try {
			token = readFileSync(env.SONGBIRD_TUNNEL_TOKEN_FILE, 'utf8');
		} catch {
			return null;
		}
	}
	return parseTunnelSettings({ hostname: env.SONGBIRD_TUNNEL_HOSTNAME, token });
}

/** True once this room server answers through the tunnel; false on timeout or if cloudflared quits. */
async function answers(publicUrl: string, timeoutMs: number, exited: Promise<number>): Promise<boolean> {
	let quit = false;
	exited.then(() => (quit = true));
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline && !quit) {
		try {
			const response = await fetch(`${publicUrl}/api/version`, { signal: AbortSignal.timeout(4000) });
			if (response.ok && 'protocol' in ((await response.json()) as object)) return true;
		} catch {
			// Not reachable yet.
		}
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
	return false;
}

/** Reads and drops a log stream, so cloudflared never blocks on a full pipe. */
function drain(stream: ReadableStream<Uint8Array>): void {
	const reader = stream.getReader();
	(async () => {
		while (!(await reader.read()).done);
	})().catch(() => {});
}

/** Reads cloudflared's log until it prints the trycloudflare.com address, or gives up. */
async function findUrl(stream: ReadableStream<Uint8Array>, timeoutMs: number): Promise<string | null> {
	const reader = stream.getReader();
	const decoder = new TextDecoder();
	let seen = '';
	const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs));
	const search = (async () => {
		for (;;) {
			const { value, done } = await reader.read();
			if (done) return null;
			seen += decoder.decode(value, { stream: true });
			const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(seen);
			if (match) {
				// Keep draining the log so cloudflared never blocks on a full pipe.
				reader.releaseLock();
				drain(stream);
				return match[0];
			}
			seen = seen.slice(-500);
		}
	})();
	return Promise.race([search, timeout]);
}
