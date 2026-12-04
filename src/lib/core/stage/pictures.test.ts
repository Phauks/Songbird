import { describe, expect, it } from 'vitest';
import {
	FADE_SECONDS,
	MAX_PICTURE_BYTES,
	MAX_PICTURES,
	MAX_PICTURES_TOTAL,
	pictureKind,
	pictureProblem,
	picturesUsage,
	pictureTitle,
	pictureType,
	slideAt,
	type Picture
} from './pictures.ts';
import { chooseRenderer, DEFAULT_LOOK, lookForSong, parseLookSettings } from './look.ts';

const bytes = (...head: number[]) => new Uint8Array([...head, ...new Array(16).fill(0)]);
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
const picture = (size: number): Picture => ({ name: 'n', title: 't', kind: 'image', type: 'image/png', bytes: size, at: 0 });

describe('uploaded pictures', () => {
	it('knows the type from the first bytes', () => {
		expect(pictureType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
		expect(pictureType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
		expect(pictureType(bytes(...ascii('GIF89a')))).toBe('image/gif');
		expect(pictureType(bytes(...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP')))).toBe('image/webp');
		expect(pictureType(bytes(0, 0, 0, 0x20, ...ascii('ftypavif')))).toBe('image/avif');
		expect(pictureType(bytes(0, 0, 0, 0x20, ...ascii('ftypisom')))).toBe('video/mp4');
		expect(pictureType(bytes(0x1a, 0x45, 0xdf, 0xa3))).toBe('video/webm');
		expect(pictureType(bytes(...ascii('<svg')))).toBeNull();
		expect(pictureType(new Uint8Array())).toBeNull();
		expect(pictureKind('video/webm')).toBe('video');
		expect(pictureKind('image/gif')).toBe('image');
	});

	it('keeps to the limits for one host', () => {
		expect(pictureProblem([], 1000, 'image/png')).toBeNull();
		expect(pictureProblem([], MAX_PICTURE_BYTES + 1, 'image/png')).toBe('too-big');
		expect(pictureProblem([], 1000, null)).toBe('not-a-picture');
		expect(pictureProblem(Array.from({ length: MAX_PICTURES }, () => picture(1)), 1, 'image/png')).toBe('too-many');
		const nearlyFull = Array.from({ length: 20 }, () => picture(MAX_PICTURE_BYTES));
		expect(pictureProblem(nearlyFull, 1, 'image/png')).toBe('full');
		expect(picturesUsage(nearlyFull)).toEqual({ files: 20, bytes: 20 * MAX_PICTURE_BYTES });
		expect(20 * MAX_PICTURE_BYTES).toBe(MAX_PICTURES_TOTAL);
	});

	it('keeps only the file name for the label', () => {
		expect(pictureTitle('C:\\Users\\Sam\\beach  day.jpg')).toBe('beach day.jpg');
		expect(pictureTitle('../loop.mp4')).toBe('loop.mp4');
		expect(pictureTitle('x'.repeat(200))).toHaveLength(120);
		expect(pictureTitle(7)).toBe('');
	});
});

describe('slides', () => {
	it('shows each picture for its time, then fades to the next', () => {
		expect(slideAt(3, 0, 15)).toEqual({ index: 0, next: 1, fade: 0 });
		expect(slideAt(3, 16, 15)).toEqual({ index: 1, next: 2, fade: 0 });
		expect(slideAt(3, 15 - FADE_SECONDS / 2, 15)!.fade).toBeCloseTo(0.5);
		expect(slideAt(3, 44, 15)).toMatchObject({ index: 2, next: 0 });
	});

	it('cuts instead of fading with reduced motion, and needs pictures', () => {
		expect(slideAt(3, 14.9, 15, true)!.fade).toBe(0);
		expect(slideAt(1, 14.9, 15)!.fade).toBe(0);
		expect(slideAt(0, 10, 15)).toBeNull();
	});

	it('is a look of its own that stays for the whole room', () => {
		expect(chooseRenderer('pictures', 'still', true, false)).toBe('slides');
		expect(lookForSong({ ...DEFAULT_LOOK, look: 'pictures', cycleLooks: true }, 3).look).toBe('pictures');
		expect(parseLookSettings({ look: 'pictures', pictureSeconds: 30 })).toEqual({ look: 'pictures', pictureSeconds: 30 });
		expect(parseLookSettings({ pictureSeconds: 7 })).toBeNull();
	});
});
