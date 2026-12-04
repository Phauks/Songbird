import { describe, expect, it } from 'vitest';
import { FADE_SECONDS, MAX_PICTURES, parsePictureFolder, pictureFiles, pictureKind, slideAt } from './pictures.ts';
import { chooseRenderer, DEFAULT_LOOK, lookForSong, parseLookSettings } from './look.ts';

describe('picture files', () => {
	it('keeps pictures and loops, drops hidden and other files', () => {
		expect(pictureKind('beach.JPG')).toBe('image');
		expect(pictureKind('loop.webm')).toBe('video');
		expect(pictureKind('.DS_Store')).toBeNull();
		expect(pictureKind('._beach.jpg')).toBeNull();
		expect(pictureKind('notes.txt')).toBeNull();
		expect(pictureKind('../secret.jpg')).toBeNull();
		expect(pictureFiles(['b10.png', 'notes.txt', 'b2.png', 'a.mp4'])).toEqual(['a.mp4', 'b2.png', 'b10.png']);
	});

	it('lists at most MAX_PICTURES', () => {
		const many = Array.from({ length: MAX_PICTURES + 20 }, (_, i) => `p${i}.jpg`);
		expect(pictureFiles(many)).toHaveLength(MAX_PICTURES);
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

	it('is a look of its own that stays all night', () => {
		expect(chooseRenderer('pictures', 'still', true, false)).toBe('slides');
		expect(lookForSong({ ...DEFAULT_LOOK, look: 'pictures', cycleLooks: true }, 3).look).toBe('pictures');
		expect(parseLookSettings({ look: 'pictures', pictureSeconds: 30 })).toEqual({ look: 'pictures', pictureSeconds: 30 });
		expect(parseLookSettings({ pictureSeconds: 7 })).toBeNull();
	});
});

describe('picture folder setting', () => {
	it('takes an absolute path or nothing', () => {
		expect(parsePictureFolder({ folder: ' /home/sam/Pictures/party ' })).toBe('/home/sam/Pictures/party');
		expect(parsePictureFolder({ folder: 'C:\\Users\\Sam\\Pictures' })).toBe('C:\\Users\\Sam\\Pictures');
		expect(parsePictureFolder({ folder: '' })).toBe('');
		expect(parsePictureFolder({ folder: 'Pictures' })).toBeNull();
		expect(parsePictureFolder({ folder: '~/Pictures' })).toBeNull();
		expect(parsePictureFolder({})).toBeNull();
	});
});
