/** Serves the built pages (`bun run build`) as a single-page app: unknown paths get the app shell. */
import { existsSync } from 'node:fs';
import { join, normalize } from 'node:path';
import type { Handler } from './config.ts';

/**
 * The home screen files. The relay serves the manifest and icons itself (relay/src/home-screen.ts),
 * so the room server never does: a browser on this computer's own address is never offered an
 * icon. The service worker is served only to pages that came through the relay
 * (src/lib/core/joining/install.ts).
 */
export function homeScreenFiles(buildDir: string, installable: (request: Request) => boolean): Handler {
	return (request, url) => {
		if (url.pathname !== '/manifest.webmanifest' && url.pathname !== '/service-worker.js') return null;
		if (url.pathname === '/manifest.webmanifest' || !installable(request)) return new Response('Not found', { status: 404 });
		// Never cached by the browser, so phones pick up a new app version right away.
		return new Response(Bun.file(join(buildDir, 'service-worker.js')), {
			headers: { 'content-type': 'text/javascript', 'cache-control': 'no-cache' }
		});
	};
}

export async function serveFile(buildDir: string, pathname: string): Promise<Response> {
	if (!existsSync(buildDir)) return new Response('Run `bun run build` first.', { status: 503 });
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return new Response('Bad path', { status: 400 });
	}
	const safe = normalize(decoded).replace(/^(\.\.[/\\])+/, '');
	const file = Bun.file(join(buildDir, safe));
	if (safe !== '/' && (await file.exists())) return new Response(file);
	// Single-page app: every other path is the app shell.
	return new Response(Bun.file(join(buildDir, 'index.html')));
}
