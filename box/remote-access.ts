import type { RemoteAccess } from '../src/lib/core/ports.ts';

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
				(async () => {
					while (!(await reader.read()).done);
				})().catch(() => {});
				return match[0];
			}
			seen = seen.slice(-500);
		}
	})();
	return Promise.race([search, timeout]);
}
