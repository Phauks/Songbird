/**
 * Pure helpers for RemoteAccess (guests joining from anywhere). The adapters that run
 * cloudflared live in box/remote-access.ts.
 */
import { firstPlaceThatWorks } from '../prep/placement.ts';
import type { RemoteAccess } from '../ports.ts';

/** A named Cloudflare Tunnel: the token from the Cloudflare dashboard and the hostname routed to it. */
export interface NamedTunnelSettings {
	/** The public hostname set up for the tunnel in the dashboard, such as sing.example.com. */
	hostname: string;
	/** The tunnel token from the dashboard. A secret: never sent to screens or saved in room.json. */
	token: string;
}

const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Tokens are base64 text; this only rules out empty, huge or odd values. */
const TOKEN = /^[A-Za-z0-9+/=_-]{32,4096}$/;

/**
 * Reads named-tunnel settings from a settings file or the environment; anything incomplete or
 * odd gives null, so the app falls back to a Quick Tunnel. A full https:// address is accepted
 * for the hostname and trimmed to the name.
 */
export function parseTunnelSettings(value: unknown): NamedTunnelSettings | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	if (typeof input.hostname !== 'string' || typeof input.token !== 'string') return null;
	const hostname = input.hostname
		.trim()
		.toLowerCase()
		.replace(/^https?:\/\//, '')
		.replace(/\/.*$/, '');
	const token = input.token.trim();
	return HOSTNAME.test(hostname) && TOKEN.test(token) ? { hostname, token } : null;
}

/**
 * Tries each way of sharing the room in order and keeps the first that opens. The list is read
 * again on every open, so a new order from the host (src/lib/core/prep/placement.ts) counts the next
 * time guests are let in from anywhere. `onFallback` hears why one was skipped.
 */
export function firstThatOpens(
	options: readonly RemoteAccess[] | (() => readonly RemoteAccess[]),
	onFallback: (skipped: RemoteAccess, error: unknown) => void = () => {}
): RemoteAccess {
	const list = typeof options === 'function' ? options : () => options;
	let active: RemoteAccess | null = null;
	return {
		get id() {
			return list()
				.map((option) => option.id)
				.join('+');
		},
		get name() {
			return active?.name ?? list()[0]?.name ?? 'Remote access';
		},
		current: () => active?.current() ?? null,
		async open(localUrl) {
			if (active?.current()) return { publicUrl: active.current()! };
			const options = list();
			if (options.length === 0) throw new Error('Every way of joining from anywhere is switched off.');
			const { place, result } = await firstPlaceThatWorks(options, (option) => option.open(localUrl), onFallback);
			active = place;
			return result;
		},
		async close() {
			const closing = active;
			active = null;
			await closing?.close();
		}
	};
}
