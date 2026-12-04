/**
 * The stage's side of the pictures and guest photos looks: reads the host's pictures and loops
 * (relay/src/pictures.ts) or the guest photos the host chose (relay/src/photos.ts), and loads each
 * picture with the host key, keeping only the few around the one showing in memory.
 */
import type { PictureKind } from '#lib/core/stage/pictures.ts';
import { photosOnStage, type GuestPhoto } from '#lib/core/stage/photos.ts';

export interface PictureEntry {
	name: string;
	kind: PictureKind;
	/** Who sent a guest photo, when they gave their name. */
	from?: string | null;
}

const SOURCES = {
	pictures: {
		list: '/api/pictures',
		file: (name: string) => `/api/pictures/file/${encodeURIComponent(name)}`,
		entries: (body: unknown) => {
			const files = (body as { files?: PictureEntry[] }).files;
			return Array.isArray(files) ? files : [];
		}
	},
	photos: {
		list: '/api/photos',
		file: (name: string) => `/api/photos/file/${encodeURIComponent(name)}`,
		entries: (body: unknown) =>
			Array.isArray(body) ? photosOnStage(body as GuestPhoto[]).map((p): PictureEntry => ({ name: p.id, kind: 'image', from: p.from })) : []
	}
} as const;

const KEEP = 4;

export class PictureSource {
	files = $state<PictureEntry[]>([]);
	private readonly urls = new Map<string, Promise<string | null>>();
	private timer: ReturnType<typeof setInterval> | null = null;

	constructor(
		private readonly key: string,
		private readonly source: keyof typeof SOURCES = 'pictures'
	) {}

	/** Reads the listing now and every so often, so new pictures and chosen photos turn up. */
	start() {
		void this.refresh();
		this.timer = setInterval(() => void this.refresh(), this.source === 'photos' ? 5_000 : 30_000);
	}

	stop() {
		if (this.timer) clearInterval(this.timer);
		for (const url of this.urls.values()) void url.then((u) => u && URL.revokeObjectURL(u));
		this.urls.clear();
	}

	async refresh() {
		try {
			const response = await fetch(SOURCES[this.source].list, { headers: { 'x-songbird-key': this.key } });
			if (!response.ok) return;
			const files = SOURCES[this.source].entries(await response.json());
			if (JSON.stringify(files) !== JSON.stringify(this.files)) this.files = files;
		} catch {
			// The stage keeps what it has; the look falls back to album glow with no pictures.
		}
	}

	/** An object URL for a picture, loaded once; older ones are let go. */
	url(name: string): Promise<string | null> {
		let found = this.urls.get(name);
		if (!found) {
			found = fetch(SOURCES[this.source].file(name), { headers: { 'x-songbird-key': this.key } })
				.then((response) => (response.ok ? response.blob() : null))
				.then((blob) => (blob ? URL.createObjectURL(blob) : null))
				.catch(() => null);
			this.urls.set(name, found);
			while (this.urls.size > KEEP) {
				const [oldest, url] = this.urls.entries().next().value!;
				this.urls.delete(oldest);
				void url.then((u) => u && URL.revokeObjectURL(u));
			}
		}
		return found;
	}
}
