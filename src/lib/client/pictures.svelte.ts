/**
 * The stage's side of the pictures look: reads the host's folder listing and loads each picture
 * with the host key (box/pictures.ts), keeping only the few around the one showing in memory.
 */
import type { PictureKind } from '#lib/core/pictures.ts';

export interface PictureEntry {
	name: string;
	kind: PictureKind;
}

const KEEP = 4;

export class PictureSource {
	files = $state<PictureEntry[]>([]);
	private readonly urls = new Map<string, Promise<string | null>>();
	private timer: ReturnType<typeof setInterval> | null = null;

	constructor(private readonly key: string) {}

	/** Reads the listing now and every 30 seconds, so new pictures in the folder turn up. */
	start() {
		void this.refresh();
		this.timer = setInterval(() => void this.refresh(), 30_000);
	}

	stop() {
		if (this.timer) clearInterval(this.timer);
		for (const url of this.urls.values()) void url.then((u) => u && URL.revokeObjectURL(u));
		this.urls.clear();
	}

	async refresh() {
		try {
			const response = await fetch('/api/pictures', { headers: { 'x-songbird-key': this.key } });
			if (!response.ok) return;
			const list = (await response.json()) as { files?: PictureEntry[] };
			const files = Array.isArray(list.files) ? list.files : [];
			if (JSON.stringify(files) !== JSON.stringify(this.files)) this.files = files;
		} catch {
			// The stage keeps what it has; the look falls back to album glow with no pictures.
		}
	}

	/** An object URL for a picture, loaded once; older ones are let go. */
	url(name: string): Promise<string | null> {
		let found = this.urls.get(name);
		if (!found) {
			found = fetch(`/api/pictures/file/${encodeURIComponent(name)}`, { headers: { 'x-songbird-key': this.key } })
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
