import { describe, expect, it } from 'vitest';
import { shareWay } from './qr-image.ts';

const file = new File(['x'], 'songbird-KXPTRM.png', { type: 'image/png' });
const share = async () => {};

describe('shareWay', () => {
	it('offers nothing without the Web Share API', () => {
		expect(shareWay({}, file)).toBe('none');
	});
	it('shares the picture when the browser takes files', () => {
		expect(shareWay({ share, canShare: () => true }, file)).toBe('picture');
	});
	it('shares the link only when files are refused or not ready', () => {
		expect(shareWay({ share, canShare: () => false }, file)).toBe('link');
		expect(shareWay({ share }, file)).toBe('link');
		expect(shareWay({ share, canShare: () => true }, null)).toBe('link');
	});
});
