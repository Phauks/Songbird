/**
 * The host's own pictures and loops for the "My pictures and loops" stage look (rules in
 * src/lib/core/stage/pictures.ts; uploads mockup approved by Trevor, 2026-12-04,
 * https://claude.ai/artifact/Cnc3HW81NJ4zMgAhaxXDTp). They belong to the host, not the room, so
 * they live in the host's own object (src/host.ts) and stay until the host removes them.
 *
 * The room (src/room.ts) checks the host key, then passes these requests on:
 *
 *   GET    /api/pictures              { files: Picture[] } in the order they were added
 *   POST   /api/pictures              the file's bytes; header x-songbird-name (URI-encoded) is
 *                                      its file name. { picture } or { problem }
 *   GET    /api/pictures/file/<name>  the file
 *   DELETE /api/pictures/file/<name>  removes it
 *
 * The list is one stored value and the bytes are SQLite rows of at most 1 MiB, as the room keeps
 * guest photos (src/photos.ts), because a SQLite row holds at most 2 MB
 * (https://developers.cloudflare.com/durable-objects/platform/limits/).
 */
import {
	MAX_PICTURE_BYTES,
	pictureKind,
	pictureProblem,
	pictureTitle,
	pictureType,
	type Picture
} from '../../src/lib/core/stage/pictures.ts';

const FILE = /^\/api\/pictures\/file\/([A-Za-z0-9_-]{16,32})$/;
/** Bytes per stored row. */
const PART = 1024 * 1024;

export function isPicturesPath(pathname: string): boolean {
	return pathname === '/api/pictures' || pathname.startsWith('/api/pictures/');
}

export class HostPictures {
	constructor(
		private readonly storage: DurableObjectStorage,
		private readonly now: () => number = Date.now
	) {}

	async handle(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const file = FILE.exec(url.pathname);
		if (url.pathname === '/api/pictures') {
			if (request.method === 'GET') return Response.json({ files: await this.list() });
			if (request.method === 'POST') return this.upload(request);
			return new Response('Method not allowed', { status: 405 });
		}
		if (!file) return Response.json({ error: 'not-found' }, { status: 404 });
		const pictures = await this.list();
		const picture = pictures.find((p) => p.name === file[1]);
		if (!picture) return new Response('Not found', { status: 404 });
		if (request.method === 'DELETE') {
			this.remove(picture.name);
			await this.storage.put('pictures', pictures.filter((p) => p.name !== picture.name));
			return Response.json({ ok: true });
		}
		if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
		const bytes = this.read(picture.name);
		if (!bytes) return new Response('Not found', { status: 404 });
		return new Response(bytes, {
			headers: { 'content-type': picture.type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' }
		});
	}

	private async list(): Promise<Picture[]> {
		return (await this.storage.get<Picture[]>('pictures')) ?? [];
	}

	private async upload(request: Request): Promise<Response> {
		if (Number(request.headers.get('content-length') ?? 0) > MAX_PICTURE_BYTES) return Response.json({ problem: 'too-big' }, { status: 413 });
		const bytes = new Uint8Array(await request.arrayBuffer());
		const type = pictureType(bytes);
		// Read the list after the bytes are in, so two uploads at once both count.
		const pictures = await this.list();
		const problem = pictureProblem(pictures, bytes.length, type);
		if (problem || !type) {
			const status = problem === 'too-big' ? 413 : problem === 'not-a-picture' ? 415 : 409;
			return Response.json({ problem: problem ?? 'not-a-picture' }, { status });
		}
		let title: string;
		try {
			title = pictureTitle(decodeURIComponent(request.headers.get('x-songbird-name') ?? ''));
		} catch {
			title = '';
		}
		const picture: Picture = { name: randomId(), title, kind: pictureKind(type), type, bytes: bytes.length, at: this.now() };
		this.write(picture.name, bytes);
		await this.storage.put('pictures', [...pictures, picture]);
		return Response.json({ picture });
	}

	private write(name: string, bytes: Uint8Array): void {
		this.ready();
		for (let part = 0; part * PART < bytes.length || part === 0; part++) {
			this.storage.sql.exec('INSERT INTO host_picture_parts (name, part, bytes) VALUES (?, ?, ?)', name, part, bytes.subarray(part * PART, (part + 1) * PART));
		}
	}

	private read(name: string): Uint8Array | null {
		this.ready();
		const rows = this.storage.sql.exec<{ bytes: ArrayBuffer }>('SELECT bytes FROM host_picture_parts WHERE name = ? ORDER BY part', name).toArray();
		if (!rows.length) return null;
		const out = new Uint8Array(rows.reduce((sum, row) => sum + row.bytes.byteLength, 0));
		let at = 0;
		for (const row of rows) {
			out.set(new Uint8Array(row.bytes), at);
			at += row.bytes.byteLength;
		}
		return out;
	}

	private remove(name: string): void {
		this.ready();
		this.storage.sql.exec('DELETE FROM host_picture_parts WHERE name = ?', name);
	}

	private ready(): void {
		this.storage.sql.exec('CREATE TABLE IF NOT EXISTS host_picture_parts (name TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (name, part))');
	}
}

function randomId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(12));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
