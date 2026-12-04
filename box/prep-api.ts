/**
 * Song prep from the admin screen, and which processing steps run (Trevor, 2026-12-03: every
 * audio step can be switched off):
 *
 *   POST /api/prep/retry {songId}   host only: tries a failed song again
 *   POST /api/prep/swap             host only: gives up on the rented machine and sends its songs
 *                                   to a fresh one (Trevor, 2026-12-04: the host can force a swap
 *                                   when a song isn't loading)
 *   GET  /api/prep/settings         the prep switches
 *   POST /api/prep/settings         host only: changes them, kept in <data>/prep-settings.json
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_PREP_SETTINGS, parsePrepSettings, type PrepSettings } from '../src/lib/core/prep/prep.ts';
import { hostOnly, type Handler } from './config.ts';

export class PrepApi {
	settings: PrepSettings;
	/** Set once song prep exists: tries a song again, false when there is nothing to retry. */
	retry: (songId: string) => boolean = () => false;
	/** Set once song prep exists: swaps the rented machine, false when no machine has songs. */
	swap: () => Promise<boolean> = async () => false;

	constructor(
		private readonly file: string,
		private readonly isHost: (request: Request) => boolean
	) {
		this.settings = loadPrepSettings(file);
	}

	readonly handle: Handler = async (request, url) => {
		if (url.pathname === '/api/prep/retry' && request.method === 'POST') {
			if (!this.isHost(request)) return hostOnly();
			const { songId } = (await request.json().catch(() => ({}))) as { songId?: unknown };
			if (typeof songId !== 'string' || !this.retry(songId)) return new Response('Nothing to retry', { status: 409 });
			return Response.json({ ok: true });
		}
		if (url.pathname === '/api/prep/swap' && request.method === 'POST') {
			if (!this.isHost(request)) return hostOnly();
			return (await this.swap()) ? Response.json({ ok: true }) : new Response('No machine has songs', { status: 409 });
		}
		if (url.pathname === '/api/prep/settings') {
			if (request.method === 'GET') return Response.json(this.settings);
			if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
			if (!this.isHost(request)) return hostOnly();
			const change = parsePrepSettings(await request.json().catch(() => null));
			if (!change) return new Response('Bad settings', { status: 400 });
			this.settings = { ...this.settings, ...change };
			saveAtomically(this.file, JSON.stringify(this.settings));
			return Response.json(this.settings);
		}
		return null;
	};
}

function loadPrepSettings(file: string): PrepSettings {
	try {
		return { ...DEFAULT_PREP_SETTINGS, ...parsePrepSettings(JSON.parse(readFileSync(file, 'utf8'))) };
	} catch {
		return { ...DEFAULT_PREP_SETTINGS };
	}
}

/** Write then rename, so a crash mid-write never leaves a half-written file (as box/room-file.ts does). */
function saveAtomically(file: string, text: string) {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(`${file}.tmp`, text);
	renameSync(`${file}.tmp`, file);
}
