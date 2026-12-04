/**
 * The "My pictures and loops" look: a folder on the host's computer whose pictures and short
 * video loops the stage shows behind the lyrics (rules in src/lib/core/stage/pictures.ts).
 *
 * Host only: the folder, its listing and its files need the host key, because the room can be
 * reached from outside the home through the Songbird relay and these are the host's own pictures.
 * Files are served only by a name in the folder's current listing, never by a path.
 *
 *   GET  /api/pictures                 -> { folder, files: [{ name, kind }] }
 *   POST /api/pictures { folder }      -> the same, after checking the folder exists ("" clears it)
 *   GET  /api/pictures/file/<name>     -> the file
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parsePictureFolder, pictureFiles, pictureKind, type PictureKind } from '../src/lib/core/stage/pictures.ts';

const FILE = /^\/api\/pictures\/file\/([^/]{1,300})$/;

export interface PictureList {
	folder: string;
	files: { name: string; kind: PictureKind }[];
	/** Set when the folder is set but cannot be read now. */
	problem?: 'missing';
}

export class Pictures {
	private folder: string;
	private listed: { at: number; list: Promise<PictureList> } | null = null;

	constructor(
		private readonly dataDir: string,
		private readonly isHost: (request: Request) => boolean
	) {
		this.folder = this.load();
	}

	/** Answers a pictures request, or returns null when the path is not one of ours. */
	async handle(request: Request, url: URL): Promise<Response | null> {
		const file = FILE.exec(url.pathname);
		if (url.pathname !== '/api/pictures' && !file) return null;
		if (!this.isHost(request)) return new Response('Host only', { status: 403 });
		if (file) {
			let name: string;
			try {
				name = decodeURIComponent(file[1]);
			} catch {
				return new Response('Not found', { status: 404 });
			}
			const { files } = await this.list();
			if (!this.folder || !files.some((f) => f.name === name)) return new Response('Not found', { status: 404 });
			return new Response(Bun.file(join(this.folder, name)), { headers: { 'cache-control': 'private, max-age=300' } });
		}
		if (request.method === 'GET') return Response.json(await this.list());
		if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
		const folder = parsePictureFolder(await request.json().catch(() => null));
		if (folder === null) return Response.json({ problem: 'not-absolute' }, { status: 400 });
		if (folder && !(await isFolder(folder))) return Response.json({ problem: 'missing' }, { status: 400 });
		this.folder = folder;
		this.save();
		this.listed = null;
		return Response.json(await this.list());
	}

	/** The folder's pictures, read again at most every 10 seconds so new ones turn up. */
	list(): Promise<PictureList> {
		const now = Date.now();
		if (!this.listed || now - this.listed.at > 10_000) this.listed = { at: now, list: this.read() };
		return this.listed.list;
	}

	private async read(): Promise<PictureList> {
		const folder = this.folder;
		if (!folder) return { folder, files: [] };
		try {
			const entries = await readdir(folder, { withFileTypes: true });
			const names = pictureFiles(entries.filter((entry) => entry.isFile()).map((entry) => entry.name));
			return { folder, files: names.map((name) => ({ name, kind: pictureKind(name)! })) };
		} catch {
			return { folder, files: [], problem: 'missing' };
		}
	}

	private settingsFile() {
		return join(this.dataDir, 'pictures.json');
	}

	private load(): string {
		try {
			return parsePictureFolder(JSON.parse(readFileSync(this.settingsFile(), 'utf8'))) ?? '';
		} catch {
			return '';
		}
	}

	private save() {
		mkdirSync(this.dataDir, { recursive: true });
		writeFileSync(this.settingsFile(), JSON.stringify({ folder: this.folder }));
	}
}

async function isFolder(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isDirectory();
	} catch {
		return false;
	}
}
