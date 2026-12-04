/**
 * The room server's settings, read once from the environment. The desktop app (src-tauri) sets
 * these when it starts the server; on a Songbird Box or in development the defaults apply.
 */
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { VersionInfo } from '../src/lib/core/updates/version.ts';

const DATA_DIR = process.env.SONGBIRD_DATA ?? join(import.meta.dir, '..', '.box-data');
const MODE: VersionInfo['mode'] = process.env.SONGBIRD_MODE === 'desktop' ? 'desktop' : 'box';

export const config = {
	port: Number(process.env.PORT ?? 8080),
	/** The built pages (`bun run build`). */
	buildDir: process.env.SONGBIRD_BUILD ?? join(import.meta.dir, '..', 'build'),
	dataDir: DATA_DIR,
	stemsDir: process.env.SONGBIRD_STEMS ?? join(DATA_DIR, 'stems'),
	downloadsDir: join(DATA_DIR, 'downloads'),
	prepSettingsFile: join(DATA_DIR, 'prep-settings.json'),
	placementFile: join(DATA_DIR, 'placement.json'),
	/**
	 * The Songbird relay for guests joining from anywhere (relay/, box/relay-access.ts).
	 * SONGBIRD_RELAY=off leaves it out; another https address points at another relay.
	 */
	relay: process.env.SONGBIRD_RELAY === 'off' ? null : (process.env.SONGBIRD_RELAY || 'https://songbird.trevorgoldsmith.dev'),
	/** Tonight's relay code and its secret, for this night only. */
	relayNightFile: join(DATA_DIR, 'relay-night.json'),
	mode: MODE,
	/** Only the desktop app (or whoever reads this server's output) knows it. */
	hostKey: process.env.SONGBIRD_HOST_KEY || randomBytes(18).toString('base64url'),
	/** How many times the desktop app has restarted this server (src-tauri/src/lib.rs). */
	restarts: Number(process.env.SONGBIRD_RESTARTS ?? 0),
	/** Helper programs, for Help and diagnostics. Songs are prepared on the rented GPU, not here. */
	tools: {
		cloudflared: process.env.CLOUDFLARED ?? 'cloudflared'
	},
	/** SONGBIRD_CATALOG=demo uses only the sample list; =musicbrainz skips Deezer. */
	catalog: process.env.SONGBIRD_CATALOG ?? ''
};

export type ServerConfig = typeof config;

/** A request from the app's own admin or stage window carries the host key in this header. */
export const HOST_KEY_HEADER = 'x-songbird-key';

/** An API handler: answers the request, or returns null when the path is not its own. */
export type Handler = (request: Request, url: URL) => Response | null | Promise<Response | null>;

export function hostOnly(): Response {
	return new Response('Host only', { status: 403 });
}

export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
