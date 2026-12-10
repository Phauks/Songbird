/**
 * Tonight's song files in the room's own storage (plan step 4: stems come through the night's
 * Durable Object). The rented machine's files arrive over its socket (src/machine-link.ts) and
 * are kept here until the night ends, when the room deletes all its storage
 * (`deleteAll`, src/room.ts). The stage then plays them from the room:
 *
 *   /api/stems/<sha256>/<model>/<file>      stems, loudness, words, beats, melody and the rest
 *   /api/downloads/<video id>.m4a           the original, when vocal removal is off
 *   /api/downloads/<video id>.video.mp4     the music video, in video mode
 *
 * the same addresses the old desktop room server used, so the stage is unchanged.
 *
 * Each file is stored as rows of 1 MiB in the object's SQLite database, so a byte range (for
 * seeking in the video) reads only its rows. A SQLite row may be up to 8 MB and an object may
 * keep 10 GB on Workers Paid, 1 GB on Free
 * (https://developers.cloudflare.com/durable-objects/platform/limits/).
 */

/** Bytes per stored row (our own choice: a stem is a few rows, and a seek reads little). */
export const PART = 1024 * 1024;

/** Paths kept here: a folder of a package, or a download. */
const STORED = /^(stems\/[0-9a-f]{64}\/[a-z0-9-]+\/[A-Za-z0-9_.-]+|downloads\/[A-Za-z0-9_-]{6,20}\.(m4a|video\.mp4)(\.loudness\.json)?)$/;

export function isStoredPath(path: string): boolean {
	return STORED.test(path) && !path.includes('..');
}

/** The stored path for a request, or null when it is not a song file. */
export function storedPathFor(pathname: string): string | null {
	const path = /^\/api\/(stems|downloads)\/(.+)$/.exec(pathname);
	if (!path) return null;
	const stored = `${path[1]}/${path[2]}`;
	return isStoredPath(stored) ? stored : null;
}

export function contentType(path: string): string {
	if (path.endsWith('.json')) return 'application/json';
	if (path.endsWith('.opus')) return 'audio/ogg; codecs=opus';
	if (path.endsWith('.m4a')) return 'audio/mp4';
	if (path.endsWith('.mp4')) return 'video/mp4';
	if (path.endsWith('.wav')) return 'audio/wav';
	return 'application/octet-stream';
}

/** The bytes a `Range` header asks for, inclusive, or 'whole' or 'unsatisfiable' (RFC 9110 section 14). */
export function byteRange(header: string | null, size: number): { first: number; last: number } | 'whole' | 'unsatisfiable' {
	const spec = header?.trim().match(/^bytes=(\d*)-(\d*)$/);
	if (!spec || (!spec[1] && !spec[2])) return 'whole';
	if (!spec[1]) {
		// The last N bytes.
		const n = Number(spec[2]);
		if (n === 0) return 'unsatisfiable';
		return { first: Math.max(0, size - n), last: size - 1 };
	}
	const first = Number(spec[1]);
	if (first >= size) return 'unsatisfiable';
	const last = spec[2] ? Math.min(Number(spec[2]), size - 1) : size - 1;
	return last < first ? 'whole' : { first, last };
}

/** Counts every change to any room's stored files in this isolate; see `SongFiles.revision`. */
let changes = 0;

export class SongFiles {
	constructor(private readonly sql: SqlStorage) {
		// A new store may stand for emptied storage (a new room in the same object), so it counts as a change.
		changes++;
		sql.exec(`CREATE TABLE IF NOT EXISTS song_files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, done INTEGER NOT NULL)`);
		sql.exec(`CREATE TABLE IF NOT EXISTS song_file_parts (path TEXT NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (path, part))`);
	}

	/**
	 * A number that changes whenever a file is kept or removed, so a reader that keeps parsed files
	 * (song-data.ts) knows when to read again. It only ever goes up, also across stores.
	 */
	get revision(): number {
		return changes;
	}

	/** Whether the whole file is here. */
	has(path: string): boolean {
		return this.sql.exec(`SELECT 1 FROM song_files WHERE path = ? AND done = 1`, path).toArray().length > 0;
	}

	size(path: string): number | null {
		const row = this.sql.exec<{ size: number }>(`SELECT size FROM song_files WHERE path = ? AND done = 1`, path).toArray()[0];
		return row ? row.size : null;
	}

	/**
	 * Keeps a file as it streams in, replacing any earlier copy. Throws (and keeps nothing) when the
	 * stream breaks, comes short of `expected` bytes, or storage is full.
	 */
	async save(path: string, body: ReadableStream<Uint8Array>, expected?: number): Promise<number> {
		if (!isStoredPath(path)) throw new Error(`not a song file path: ${path}`);
		this.remove(path);
		this.sql.exec(`INSERT INTO song_files (path, size, done) VALUES (?, 0, 0)`, path);
		let size = 0;
		let part = 0;
		let buffer = new Uint8Array(PART);
		let filled = 0;
		const flush = () => {
			if (!filled) return;
			this.sql.exec(`INSERT INTO song_file_parts (path, part, data) VALUES (?, ?, ?)`, path, part++, buffer.slice(0, filled));
			filled = 0;
		};
		try {
			for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
				let at = 0;
				while (at < chunk.length) {
					const take = Math.min(PART - filled, chunk.length - at);
					buffer.set(chunk.subarray(at, at + take), filled);
					filled += take;
					at += take;
					if (filled === PART) {
						flush();
						buffer = new Uint8Array(PART);
					}
				}
				size += chunk.length;
			}
			flush();
			if (expected !== undefined && Number.isFinite(expected) && expected !== size) throw new Error(`${path} came short: ${size} of ${expected} bytes`);
			this.sql.exec(`UPDATE song_files SET size = ?, done = 1 WHERE path = ?`, size, path);
			changes++;
			return size;
		} catch (error) {
			this.remove(path);
			throw error;
		}
	}

	/** A small file as text, or null when it is not here. */
	text(path: string): string | null {
		if (!this.has(path)) return null;
		const parts = this.sql.exec<{ data: ArrayBuffer }>(`SELECT data FROM song_file_parts WHERE path = ? ORDER BY part`, path).toArray();
		const decoder = new TextDecoder();
		return parts.map((row, i) => decoder.decode(new Uint8Array(row.data), { stream: i < parts.length - 1 })).join('');
	}

	/** Bytes kept under a path prefix, such as one package's stem folder. */
	bytesUnder(prefix: string): number {
		const row = this.sql.exec<{ bytes: number | null }>(`SELECT sum(size) AS bytes FROM song_files WHERE substr(path, 1, ?) = ?`, prefix.length, prefix).toArray()[0];
		return row?.bytes ?? 0;
	}

	/** Removes every file under a path prefix. */
	removeUnder(prefix: string): void {
		changes++;
		this.sql.exec(`DELETE FROM song_file_parts WHERE substr(path, 1, ?) = ?`, prefix.length, prefix);
		this.sql.exec(`DELETE FROM song_files WHERE substr(path, 1, ?) = ?`, prefix.length, prefix);
	}

	remove(path: string): void {
		changes++;
		this.sql.exec(`DELETE FROM song_file_parts WHERE path = ?`, path);
		this.sql.exec(`DELETE FROM song_files WHERE path = ?`, path);
	}

	/** Serves a file, or the byte range asked for, read row by row. */
	serve(path: string, request: Request): Response {
		const size = this.size(path);
		if (size === null) return Response.json({ error: 'not-found' }, { status: 404 });
		const type = contentType(path);
		const common = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=86400' };
		const range = byteRange(request.headers.get('range'), size);
		if (range === 'unsatisfiable') return new Response(null, { status: 416, headers: { ...common, 'content-range': `bytes */${size}` } });
		const { first, last } = range === 'whole' ? { first: 0, last: size - 1 } : range;
		const length = size === 0 ? 0 : last - first + 1;
		const headers: Record<string, string> = { ...common, 'content-length': String(length) };
		if (range !== 'whole') headers['content-range'] = `bytes ${first}-${last}/${size}`;
		if (request.method === 'HEAD' || length === 0) return new Response(null, { status: range === 'whole' ? 200 : 206, headers });
		const sql = this.sql;
		let part = Math.floor(first / PART);
		const lastPart = Math.floor(last / PART);
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (part > lastPart) return controller.close();
				const row = sql.exec<{ data: ArrayBuffer }>(`SELECT data FROM song_file_parts WHERE path = ? AND part = ?`, path, part).toArray()[0];
				if (!row) return controller.error(new Error(`${path} lost part ${part}`));
				const start = part * PART;
				const bytes = new Uint8Array(row.data);
				const from = Math.max(0, first - start);
				const to = Math.min(bytes.length, last - start + 1);
				controller.enqueue(bytes.slice(from, to));
				part++;
			}
		});
		return new Response(body, { status: range === 'whole' ? 200 : 206, headers });
	}
}
