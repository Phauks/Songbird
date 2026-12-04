/**
 * Where each job runs, in the host's order (rules in src/lib/core/placement.ts):
 *
 *   GET  /api/placement   host only: the order and switches for each job
 *   POST /api/placement   host only: changes them, kept in <data>/placement.json
 *
 * A change counts the next time a job starts, for example the next time "Let guests join from
 * anywhere" opens; what is running now keeps going.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadPlacement, parsePlacement, type PlacementSettings } from '../src/lib/core/placement.ts';
import { hostOnly, type Handler } from './config.ts';

export class PlacementApi {
	settings: PlacementSettings;

	constructor(
		private readonly file: string,
		private readonly isHost: (request: Request) => boolean
	) {
		this.settings = readPlacement(file);
	}

	readonly handle: Handler = async (request, url) => {
		if (url.pathname !== '/api/placement') return null;
		if (!this.isHost(request)) return hostOnly();
		if (request.method === 'GET') return Response.json(this.settings);
		if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
		const change = parsePlacement(await request.json().catch(() => null));
		if (!change) return new Response('Bad settings', { status: 400 });
		this.settings = { ...this.settings, ...change };
		saveAtomically(this.file, JSON.stringify(this.settings));
		return Response.json(this.settings);
	};
}

function readPlacement(file: string): PlacementSettings {
	try {
		return loadPlacement(JSON.parse(readFileSync(file, 'utf8')));
	} catch {
		return loadPlacement(null);
	}
}

/** Write then rename, so a crash mid-write never leaves a half-written file (as box/room-file.ts does). */
function saveAtomically(file: string, text: string) {
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(`${file}.tmp`, text);
	renameSync(`${file}.tmp`, file);
}
