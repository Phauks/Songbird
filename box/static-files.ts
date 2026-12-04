/** Serves the built pages (`bun run build`) as a single-page app: unknown paths get the app shell. */
import { existsSync } from 'node:fs';
import { join, normalize } from 'node:path';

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
