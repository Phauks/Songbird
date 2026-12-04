/**
 * The "My pictures and loops" stage look (approved Stage look mockup, 2026-12-03; uploads mockup
 * approved by Trevor, 2026-12-04, https://claude.ai/artifact/Cnc3HW81NJ4zMgAhaxXDTp): pictures and
 * short video loops the host uploads, shown one after another behind the lyrics. Pure
 * TypeScript: the relay keeps them with the host's own data (relay/src/pictures.ts), the
 * Soundstage shows them (src/lib/ui/StageBackground.svelte).
 */

import { clipGraphemes } from '../languages/text.ts';

export type PictureKind = 'image' | 'video';

/** One uploaded picture or loop. `name` is its id; `title` is the file name it was uploaded as. */
export interface Picture {
	name: string;
	title: string;
	kind: PictureKind;
	type: PictureType;
	bytes: number;
	/** When it was uploaded (ms); pictures show in this order. */
	at: number;
}

export type PictureType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | 'image/avif' | 'video/mp4' | 'video/webm';

/**
 * Limits for one host (our own choice, approved with the mockup): enough for a long slideshow,
 * well under the 10 GB a Durable Object holds on Workers Paid
 * (https://developers.cloudflare.com/durable-objects/platform/limits/).
 */
export const MAX_PICTURES = 60;
export const MAX_PICTURE_BYTES = 25_000_000;
export const MAX_PICTURES_TOTAL = 500_000_000;

/** The file type from its first bytes, never from its name or what the browser claims. */
export function pictureType(bytes: Uint8Array): PictureType | null {
	const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
	if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return 'image/png';
	if (bytes.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) return 'image/gif';
	if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
	if (bytes.length >= 4 && [0x1a, 0x45, 0xdf, 0xa3].every((b, i) => bytes[i] === b)) return 'video/webm';
	if (bytes.length >= 12 && ascii(4, 8) === 'ftyp') return /^avi[fs]$/.test(ascii(8, 12)) ? 'image/avif' : 'video/mp4';
	return null;
}

export function pictureKind(type: PictureType): PictureKind {
	return type.startsWith('video/') ? 'video' : 'image';
}

export type PictureProblem = 'too-big' | 'not-a-picture' | 'too-many' | 'full';

/** Why an upload of `size` bytes cannot be kept, or null when it can. */
export function pictureProblem(pictures: readonly Picture[], size: number, type: PictureType | null): PictureProblem | null {
	if (size > MAX_PICTURE_BYTES) return 'too-big';
	if (!type) return 'not-a-picture';
	if (pictures.length >= MAX_PICTURES) return 'too-many';
	if (pictures.reduce((sum, picture) => sum + picture.bytes, 0) + size > MAX_PICTURES_TOTAL) return 'full';
	return null;
}

/** A file name as it is kept for its label: no folders, trimmed, at most 120 characters. */
export function pictureTitle(name: unknown): string {
	if (typeof name !== 'string') return '';
	return clipGraphemes((name.split(/[\\/]/).pop() ?? '').replace(/\s+/g, ' ').trim(), 120);
}

/** What the host screen shows under the grid. */
export function picturesUsage(pictures: readonly Picture[]): { files: number; bytes: number } {
	return { files: pictures.length, bytes: pictures.reduce((sum, picture) => sum + picture.bytes, 0) };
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
