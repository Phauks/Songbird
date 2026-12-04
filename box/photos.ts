/**
 * Guest photos on the room server (rules in src/lib/core/stage/photos.ts). Photos are kept in
 * <data>/photos/ with an index, photos.json, and never leave this computer.
 *
 *   POST   /api/photos                   guest: the photo's bytes; headers x-songbird-device and,
 *                                        to show a name, x-songbird-name (URI-encoded)
 *   GET    /api/photos/mine?device=<id>  guest: [{ id, state }] for that phone
 *   GET    /api/photos                   host: every photo, newest first, without phone ids
 *   POST   /api/photos/<id> { state }    host: "shown" or "declined" (a declined photo's file is deleted)
 *   DELETE /api/photos                   host: delete tonight's photos
 *   GET    /api/photos/file/<id>         host: the photo
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
	expiredPhotos,
	MAX_PHOTO_BYTES,
	parsePhotoDecision,
	photoProblem,
	photosForHost,
	photoSender,
	photosFrom,
	photoType,
	type GuestPhoto
} from '../src/lib/core/stage/photos.ts';

const ID = /^[A-Za-z0-9_-]{16,32}$/;
const DEVICE = /^[A-Za-z0-9_-]{8,64}$/;
const ONE = /^\/api\/photos\/([A-Za-z0-9_-]{16,32})$/;
const FILE = /^\/api\/photos\/file\/([A-Za-z0-9_-]{16,32})$/;

export class GuestPhotos {
	private photos: GuestPhoto[];
	private readonly dir: string;

	constructor(
		dataDir: string,
		private readonly isHost: (request: Request) => boolean,
		/** Whether guests may send photos now (the room's display settings). */
		private readonly accepting: () => boolean,
		private readonly now: () => number = Date.now
	) {
		this.dir = join(dataDir, 'photos');
		this.photos = this.load();
		this.expire();
		setInterval(() => this.expire(), 60 * 60 * 1000).unref?.();
	}

	/** Answers a photos request, or returns null when the path is not one of ours. */
	async handle(request: Request, url: URL): Promise<Response | null> {
		const path = url.pathname;
		if (path === '/api/photos' && request.method === 'POST') return this.upload(request);
		if (path === '/api/photos/mine') {
			const device = url.searchParams.get('device') ?? '';
			return DEVICE.test(device) ? Response.json(photosFrom(this.photos, device)) : Response.json([]);
		}
		const file = FILE.exec(path);
		const one = ONE.exec(path);
		if (path !== '/api/photos' && !file && !one) return null;
		if (!this.isHost(request)) return new Response('Host only', { status: 403 });
		if (file) {
			const photo = this.photos.find((p) => p.id === file[1] && p.state !== 'declined');
			const filePath = photo ? this.filePath(photo.id) : '';
			if (!photo || !existsSync(filePath)) return new Response('Not found', { status: 404 });
			return new Response(Bun.file(filePath), {
				headers: { 'content-type': photo.type, 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' }
			});
		}
		if (one) {
			if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
			const state = parsePhotoDecision(await request.json().catch(() => null));
			const photo = this.photos.find((p) => p.id === one[1]);
			if (!state || !photo) return new Response('Not found', { status: 404 });
			photo.state = state;
			if (state === 'declined') rmSync(this.filePath(photo.id), { force: true });
			this.save();
			return Response.json({ ok: true });
		}
		if (request.method === 'GET') return Response.json(photosForHost(this.photos));
		if (request.method === 'DELETE') {
			this.clear();
			return Response.json({ ok: true });
		}
		return new Response('Method not allowed', { status: 405 });
	}

	/** Deletes every photo: the night is over. */
	clear() {
		rmSync(this.dir, { recursive: true, force: true });
		this.photos = [];
	}

	private async upload(request: Request): Promise<Response> {
		const device = request.headers.get('x-songbird-device') ?? '';
		if (!DEVICE.test(device)) return Response.json({ problem: 'failed' }, { status: 400 });
		const length = Number(request.headers.get('content-length') ?? 0);
		if (length > MAX_PHOTO_BYTES) return Response.json({ problem: 'too-big' }, { status: 413 });
		const bytes = new Uint8Array(await request.arrayBuffer());
		const now = this.now();
		const problem = photoProblem(this.photos, { device, bytes, accepting: this.accepting() }, now);
		if (problem) return Response.json({ problem }, { status: problem === 'too-big' ? 413 : 409 });
		let from: string | null = null;
		try {
			from = photoSender(decodeURIComponent(request.headers.get('x-songbird-name') ?? ''));
		} catch {
			from = null;
		}
		const photo: GuestPhoto = { id: randomBytes(12).toString('base64url'), from, device, at: now, state: 'waiting', type: photoType(bytes)! };
		mkdirSync(this.dir, { recursive: true });
		writeFileSync(this.filePath(photo.id), bytes);
		this.photos.push(photo);
		this.save();
		return Response.json({ id: photo.id });
	}

	private expire() {
		const old = new Set(expiredPhotos(this.photos, this.now()).map((photo) => photo.id));
		if (!old.size) return;
		for (const id of old) rmSync(this.filePath(id), { force: true });
		this.photos = this.photos.filter((photo) => !old.has(photo.id));
		this.save();
	}

	private filePath(id: string) {
		if (!ID.test(id)) throw new Error('bad photo id');
		return join(this.dir, id);
	}

	private load(): GuestPhoto[] {
		try {
			const list = JSON.parse(readFileSync(join(this.dir, 'photos.json'), 'utf8')) as GuestPhoto[];
			return Array.isArray(list) ? list.filter((photo) => ID.test(photo?.id ?? '') && DEVICE.test(photo?.device ?? '')) : [];
		} catch {
			return [];
		}
	}

	private save() {
		mkdirSync(this.dir, { recursive: true });
		writeFileSync(join(this.dir, 'photos.json'), JSON.stringify(this.photos));
	}
}
