/**
 * The "My pictures and loops" stage look (approved Stage look mockup, 2026-12-03): pictures and
 * short video loops from a folder on the host's computer, shown one after another behind the
 * lyrics. Pure TypeScript: the room server lists and serves the folder (box/pictures.ts), the
 * stage shows them (src/lib/ui/StageBackground.svelte).
 */

/** Picture and loop files the stage can show. Videos play muted and loop. */
const IMAGE = /\.(jpe?g|png|webp|gif|avif)$/i;
const VIDEO = /\.(mp4|webm|m4v)$/i;

/** Most files listed from one folder, so a huge folder cannot slow the stage. */
export const MAX_PICTURES = 500;

export type PictureKind = 'image' | 'video';

/** What a file is, or null when the stage does not show it (hidden files, other types). */
export function pictureKind(name: string): PictureKind | null {
	if (name.startsWith('.') || name.includes('/') || name.includes('\\')) return null;
	if (IMAGE.test(name)) return 'image';
	if (VIDEO.test(name)) return 'video';
	return null;
}

/** The files of a folder listing the stage shows, in a steady order, at most MAX_PICTURES. */
export function pictureFiles(names: readonly string[]): string[] {
	return names
		.filter((name) => pictureKind(name) !== null)
		.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
		.slice(0, MAX_PICTURES);
}

export interface Slide {
	/** The picture showing. */
	index: number;
	/** The picture that comes after it, loaded ahead. */
	next: number;
	/** How far the change to `next` has gone, 0 to 1 (always 0 with reduced motion). */
	fade: number;
}

/** Seconds a change from one picture to the next takes. */
export const FADE_SECONDS = 1.5;

/**
 * Which picture shows at `now` (seconds, from the wall clock, so every stage screen agrees). Each
 * stays `seconds`, then fades into the next over its last FADE_SECONDS, or cuts with `reduced`.
 */
export function slideAt(count: number, now: number, seconds: number, reduced = false): Slide | null {
	if (count <= 0 || !(seconds > 0)) return null;
	const step = Math.floor(now / seconds);
	const index = ((step % count) + count) % count;
	const next = (index + 1) % count;
	const into = now - step * seconds;
	const fade = reduced || count === 1 ? 0 : Math.max(0, Math.min(1, (into - (seconds - FADE_SECONDS)) / FADE_SECONDS));
	return { index, next, fade };
}

/** Checks the folder setting the host sends: an absolute path, nothing else. */
export function parsePictureFolder(value: unknown): string | null {
	if (typeof value !== 'object' || value === null) return null;
	const folder = (value as Record<string, unknown>).folder;
	if (typeof folder !== 'string') return null;
	const trimmed = folder.trim();
	if (trimmed === '') return '';
	if (trimmed.length > 1000 || trimmed.includes('\0')) return null;
	// Absolute on any system: /home/..., ~ is not expanded, C:\... or \\server\share on Windows.
	if (!/^(\/|[A-Za-z]:[\\/]|\\\\)/.test(trimmed)) return null;
	return trimmed;
}
