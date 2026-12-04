import { describe, expect, it } from 'vitest';
import {
	expiredPhotos,
	MAX_PHOTO_BYTES,
	MAX_PHOTOS,
	parsePhotoDecision,
	PHOTO_GAP_MS,
	PHOTO_LIFETIME_MS,
	photoProblem,
	photosForHost,
	photoSender,
	photosFrom,
	photosOnStage,
	photoType,
	type GuestPhoto
} from './photos.ts';
import { chooseRenderer, DEFAULT_LOOK, lookForSong, parseLookSettings, upgradeLook } from './look.ts';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const WEBP = new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 ');

function photo(id: string, device: string, at: number, state: GuestPhoto['state'] = 'waiting'): GuestPhoto {
	return { id, from: 'Maya', device, at, state, type: 'image/jpeg' };
}

describe('guest photo uploads', () => {
	it('knows a photo by its first bytes, not its name', () => {
		expect(photoType(JPEG)).toBe('image/jpeg');
		expect(photoType(PNG)).toBe('image/png');
		expect(photoType(WEBP)).toBe('image/webp');
		expect(photoType(new TextEncoder().encode('<svg onload=alert(1)>'))).toBeNull();
		expect(photoType(new Uint8Array())).toBeNull();
	});

	it('takes a photo only while guests may send them, within the limits', () => {
		const now = 1_000_000;
		const ok = { device: 'phone-a', bytes: JPEG, accepting: true };
		expect(photoProblem([], ok, now)).toBeNull();
		expect(photoProblem([], { ...ok, accepting: false }, now)).toBe('photos-off');
		expect(photoProblem([], { ...ok, bytes: new Uint8Array(MAX_PHOTO_BYTES + 1) }, now)).toBe('too-big');
		expect(photoProblem([], { ...ok, bytes: new Uint8Array([1, 2, 3]) }, now)).toBe('not-a-photo');
		expect(photoProblem([photo('1', 'phone-a', now - 1000)], ok, now)).toBe('too-soon');
		const three = ['1', '2', '3'].map((id, i) => photo(id, 'phone-a', now - PHOTO_GAP_MS * (i + 1)));
		expect(photoProblem(three, ok, now)).toBe('too-many-waiting');
		// Another phone is not held up by this one.
		expect(photoProblem(three, { ...ok, device: 'phone-b' }, now)).toBeNull();
		const full = Array.from({ length: MAX_PHOTOS }, (_, i) => photo(String(i), `p${i}`, 0, 'shown'));
		expect(photoProblem(full, ok, now)).toBe('full');
	});

	it('keeps a short sender name or none', () => {
		expect(photoSender('  Maya   Lee ')).toBe('Maya Lee');
		expect(photoSender('')).toBeNull();
		expect(photoSender(42)).toBeNull();
		expect(photoSender('x'.repeat(80))).toHaveLength(48);
	});
});

describe('the host decides', () => {
	it('reads only show or decline', () => {
		expect(parsePhotoDecision({ state: 'shown' })).toBe('shown');
		expect(parsePhotoDecision({ state: 'declined' })).toBe('declined');
		expect(parsePhotoDecision({ state: 'waiting' })).toBeNull();
		expect(parsePhotoDecision(null)).toBeNull();
	});

	it('gives each screen only what it needs', () => {
		const photos = [photo('a', 'phone-a', 1, 'shown'), photo('b', 'phone-b', 3), photo('c', 'phone-a', 2, 'declined')];
		expect(photosForHost(photos).map((p) => p.id)).toEqual(['b', 'c', 'a']);
		expect(photosForHost(photos)[0]).not.toHaveProperty('device');
		expect(photosOnStage(photos).map((p) => p.id)).toEqual(['a']);
		expect(photosFrom(photos, 'phone-a')).toEqual([
			{ id: 'c', state: 'declined' },
			{ id: 'a', state: 'shown' }
		]);
	});

	it('lets photos go after a day', () => {
		const photos = [photo('old', 'p', 0), photo('new', 'p', PHOTO_LIFETIME_MS)];
		expect(expiredPhotos(photos, PHOTO_LIFETIME_MS).map((p) => p.id)).toEqual(['old']);
	});
});

describe('guest photos settings', () => {
	it('are off until the host turns them on, and the look stays all night', () => {
		expect(DEFAULT_LOOK.guestPhotos).toBe(false);
		expect(upgradeLook({}).photoNames).toBe(true);
		expect(parseLookSettings({ guestPhotos: true, photoNames: false, look: 'photos' })).toEqual({ guestPhotos: true, photoNames: false, look: 'photos' });
		expect(parseLookSettings({ guestPhotos: 'yes' })).toBeNull();
		expect(chooseRenderer('photos', 'shader', false, true)).toBe('slides');
		expect(lookForSong({ ...DEFAULT_LOOK, look: 'photos', cycleLooks: true }, 2).look).toBe('photos');
	});
});
