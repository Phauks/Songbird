/**
 * Guest photos (mockups approved by Trevor, 2026-12-03 15:21 PT): guests send photos from their
 * phones, the host shows or declines each one, and the Guest photos stage look shows the ones
 * the host chose, with the sender's name when the host allows it. Pure TypeScript: the room
 * server stores them (box/photos.ts), the phone, admin and stage screens draw them.
 *
 * Privacy (our own design): the phone shrinks a photo and re-encodes it before sending, which
 * also drops its location and camera details; photos stay on the host's computer, only host
 * screens can open them, and they are deleted when the night's recap shows or a day later.
 */

export type PhotoState = 'waiting' | 'shown' | 'declined';

export interface GuestPhoto {
	id: string;
	/** The sender's name, when they chose to show it. */
	from: string | null;
	/** The phone that sent it, so it can see how its photos are doing. Never sent to screens. */
	device: string;
	at: number;
	state: PhotoState;
	type: PhotoType;
}

/** What a guest's phone sees about the photos it sent. */
export interface MyPhoto {
	id: string;
	state: PhotoState;
}

export type PhotoType = 'image/jpeg' | 'image/png' | 'image/webp';

/** Largest photo accepted. Phones shrink photos to PHOTO_EDGE first, so this is room to spare. */
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
/** Longest side, in pixels, a phone shrinks a photo to before sending. */
export const PHOTO_EDGE = 1600;
/** Photos one phone can have waiting for the host at once. */
export const MAX_WAITING_PER_PHONE = 3;
/** Photos kept in all for one night. */
export const MAX_PHOTOS = 200;
/** Time between two photos from one phone. */
export const PHOTO_GAP_MS = 10_000;
/** Photos are deleted this long after they were sent, if the night never ends. */
export const PHOTO_LIFETIME_MS = 24 * 60 * 60 * 1000;

export type PhotoProblem = 'photos-off' | 'too-big' | 'not-a-photo' | 'too-many-waiting' | 'too-soon' | 'full';

/** The file type from the photo's first bytes, never from what the phone claims. */
export function photoType(bytes: Uint8Array): PhotoType | null {
	if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
	if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return 'image/png';
	const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
	if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
	return null;
}

/** Why a photo from `device` cannot be taken now, or null when it can. */
export function photoProblem(
	photos: readonly GuestPhoto[],
	upload: { device: string; bytes: Uint8Array; accepting: boolean },
	now: number
): PhotoProblem | null {
	if (!upload.accepting) return 'photos-off';
	if (upload.bytes.length > MAX_PHOTO_BYTES) return 'too-big';
	if (!photoType(upload.bytes)) return 'not-a-photo';
	const mine = photos.filter((photo) => photo.device === upload.device);
	if (mine.some((photo) => now - photo.at < PHOTO_GAP_MS)) return 'too-soon';
	if (mine.filter((photo) => photo.state === 'waiting').length >= MAX_WAITING_PER_PHONE) return 'too-many-waiting';
	if (photos.length >= MAX_PHOTOS) return 'full';
	return null;
}

/** A sender's name as it is kept: trimmed, at most 48 letters, or null for none. */
export function photoSender(name: unknown): string | null {
	if (typeof name !== 'string') return null;
	const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, 48);
	return trimmed || null;
}

/** The host's decision on one photo. */
export function parsePhotoDecision(value: unknown): 'shown' | 'declined' | null {
	if (typeof value !== 'object' || value === null) return null;
	const state = (value as Record<string, unknown>).state;
	return state === 'shown' || state === 'declined' ? state : null;
}

/** Photos old enough to delete. */
export function expiredPhotos(photos: readonly GuestPhoto[], now: number): GuestPhoto[] {
	return photos.filter((photo) => now - photo.at >= PHOTO_LIFETIME_MS);
}

/** The photos host screens see, newest first, without the phones they came from. */
export function photosForHost(photos: readonly GuestPhoto[]): Omit<GuestPhoto, 'device'>[] {
	return [...photos].sort((a, b) => b.at - a.at).map(({ device: _device, ...photo }) => photo);
}

/** The photos the stage shows, in the order they were chosen. */
export function photosOnStage(photos: readonly GuestPhoto[]): GuestPhoto[] {
	return photos.filter((photo) => photo.state === 'shown').sort((a, b) => a.at - b.at);
}

export function photosFrom(photos: readonly GuestPhoto[], device: string): MyPhoto[] {
	return photos
		.filter((photo) => photo.device === device)
		.sort((a, b) => b.at - a.at)
		.map(({ id, state }) => ({ id, state }));
}

/** Short words for what went wrong, shown on the phone. */
export const PHOTO_PROBLEM_WORDS: Record<PhotoProblem | 'failed', string> = {
	'photos-off': 'The host has turned off guest photos for now.',
	'too-big': 'That photo is too big to send. Try another one.',
	'not-a-photo': 'That file isn’t a photo Songbird can show. Try a JPEG or PNG.',
	'too-many-waiting': 'You have 3 photos waiting for the host. Send more once they’ve had a look.',
	'too-soon': 'Wait a few seconds before sending another photo.',
	full: 'The room has all the photos it can hold tonight.',
	failed: 'The photo didn’t send. Check you’re still on the party’s Wi-Fi and try again.'
};
