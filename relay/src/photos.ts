/**
 * Guest photos in the room (rules in src/lib/core/stage/photos.ts), moved here from the desktop
 * room server when Songbird moved to the browser (Trevor, 2026-12-04: "Yes, browser only").
 *
 *   POST   /api/photos                   guest: the photo's bytes; headers x-songbird-device and,
 *                                        to show a name, x-songbird-name (URI-encoded)
 *   GET    /api/photos/mine?device=<id>  guest: [{ id, state }] for that device
 *   GET    /api/photos                   host: every photo, newest first, without device ids
 *   POST   /api/photos/<id> { state }    host: "shown" or "declined" (a declined photo's file is deleted)
 *   DELETE /api/photos                   host: delete the room's photos
 *   GET    /api/photos/file/<id>         host: the photo
 *
 * Photos are kept only in the room's own storage: the list as one value, the bytes in SQLite rows
 * of at most 1 MiB (as src/song-files.ts keeps song files). They are deleted when the recap shows,
 * a day after they were sent, or when the room closes and its storage is deleted.
 */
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
} from '../../src/lib/core/stage/photos.ts';

const DEVICE = /^[A-Za-z0-9_-]{8,64}$/;
const ONE = /^\/api\/photos\/([A-Za-z0-9_-]{16,32})$/;
const FILE = /^\/api\/photos\/file\/([A-Za-z0-9_-]{16,32})$/;
/** Bytes per stored row. */
const PART = 1024 * 1024;

export function isPhotosPath(pathname: string): boolean {
	return pathname === '/api/photos' || pathname.startsWith('/api/photos/');
}

export class RoomPhotos {
	constructor(
		private readonly storage: DurableObjectStorage,
		/** Whether guests may send photos now (the host's "Let guests send photos" switch). */
		private readonly accepting: () => Promise<boolean>,
		/** Device ids the host blocked from the room (room-screens.ts); their photos are refused too. */
		private readonly blocked: () => Promise<readonly string[]> = async () => [],
		private readonly now: () => number = Date.now
	) {}

	/** `isScreen` also lets in a screen added by its code (src/screens.ts), to read what the Soundstage shows. */
	async handle(request: Request, url: URL, isHost: () => Promise<boolean>, isScreen: () => Promise<boolean> = isHost): Promise<Response> {
		const path = url.pathname;
		let photos = await this.expire();
		if (path === '/api/photos' && request.method === 'POST') return this.upload(request, photos);
		if (path === '/api/photos/mine') {
			const device = url.searchParams.get('device') ?? '';
			return Response.json(DEVICE.test(device) ? photosFrom(photos, device) : []);
		}
		const file = FILE.exec(path);
		const one = ONE.exec(path);
		if (path !== '/api/photos' && !file && !one) return Response.json({ error: 'not-found' }, { status: 404 });
		const reading = request.method === 'GET' && !one;
		if (!(await (reading ? isScreen() : isHost()))) return Response.json({ error: 'host-only' }, { status: 403 });
		if (file) {
			const photo = photos.find((p) => p.id === file[1] && p.state !== 'declined');
			const bytes = photo ? this.read(photo.id) : null;
			if (!photo || !bytes) return new Response('Not found', { status: 404 });
			return new Response(bytes, { headers: { 'content-type': photo.type, 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff' } });
		}
		if (one) {
			if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
			const state = parsePhotoDecision(await request.json().catch(() => null));
			const photo = photos.find((p) => p.id === one[1]);
			if (!state || !photo) return new Response('Not found', { status: 404 });
			photos = photos.map((p) => (p.id === photo.id ? { ...p, state } : p));
			if (state === 'declined') this.remove(photo.id);
			await this.save(photos);
			return Response.json({ ok: true });
		}
		if (request.method === 'GET') return Response.json(photosForHost(photos));
		if (request.method === 'DELETE') {
			await this.clear();
			return Response.json({ ok: true });
		}
		return new Response('Method not allowed', { status: 405 });
	}

	/** Deletes every photo: the recap showed. */
	async clear(): Promise<void> {
		this.ready();
		this.storage.sql.exec('DELETE FROM guest_photo_parts');
		await this.storage.delete('guestPhotos');
	}

	private async upload(request: Request, photos: GuestPhoto[]): Promise<Response> {
		const device = request.headers.get('x-songbird-device') ?? '';
		if (!DEVICE.test(device)) return Response.json({ problem: 'failed' }, { status: 400 });
		// The device id is the one the guest's socket joined with, so a block covers photos as it covers the socket.
		if ((await this.blocked()).includes(device)) return Response.json({ problem: 'failed' }, { status: 403 });
		if (Number(request.headers.get('content-length') ?? 0) > MAX_PHOTO_BYTES) return Response.json({ problem: 'too-big' }, { status: 413 });
		const bytes = new Uint8Array(await request.arrayBuffer());
		const now = this.now();
		const problem = photoProblem(photos, { device, bytes, accepting: await this.accepting() }, now);
		if (problem) return Response.json({ problem }, { status: problem === 'too-big' ? 413 : 409 });
		let from: string | null;
		try {
			from = photoSender(decodeURIComponent(request.headers.get('x-songbird-name') ?? ''));
		} catch {
			from = null;
		}
		const photo: GuestPhoto = { id: randomId(), from, device, at: now, state: 'waiting', type: photoType(bytes)! };
		this.write(photo.id, bytes);
		await this.save([...photos, photo]);
		return Response.json({ id: photo.id });
	}

	/** The list, without photos a day old (their bytes are deleted too). */
	private async expire(): Promise<GuestPhoto[]> {
		const photos = (await this.storage.get<GuestPhoto[]>('guestPhotos')) ?? [];
		const old = new Set(expiredPhotos(photos, this.now()).map((photo) => photo.id));
		if (!old.size) return photos;
		for (const id of old) this.remove(id);
		const kept = photos.filter((photo) => !old.has(photo.id));
		await this.save(kept);
		return kept;
	}

	private async save(photos: GuestPhoto[]): Promise<void> {
		await this.storage.put('guestPhotos', photos);
	}

	private write(id: string, bytes: Uint8Array): void {
		this.ready();
		for (let part = 0; part * PART < bytes.length || part === 0; part++) {
			this.storage.sql.exec('INSERT INTO guest_photo_parts (id, part, bytes) VALUES (?, ?, ?)', id, part, bytes.subarray(part * PART, (part + 1) * PART));
		}
	}

	private read(id: string): Uint8Array | null {
		this.ready();
		const rows = this.storage.sql.exec<{ bytes: ArrayBuffer }>('SELECT bytes FROM guest_photo_parts WHERE id = ? ORDER BY part', id).toArray();
		if (!rows.length) return null;
		const out = new Uint8Array(rows.reduce((sum, row) => sum + row.bytes.byteLength, 0));
		let at = 0;
		for (const row of rows) {
			out.set(new Uint8Array(row.bytes), at);
			at += row.bytes.byteLength;
		}
		return out;
	}

	private remove(id: string): void {
		this.ready();
		this.storage.sql.exec('DELETE FROM guest_photo_parts WHERE id = ?', id);
	}

	/** The table is made again after the room's storage is deleted for a new room. */
	private ready(): void {
		this.storage.sql.exec('CREATE TABLE IF NOT EXISTS guest_photo_parts (id TEXT NOT NULL, part INTEGER NOT NULL, bytes BLOB NOT NULL, PRIMARY KEY (id, part))');
	}
}

function randomId(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(12));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
