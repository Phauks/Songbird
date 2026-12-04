import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { relayJoinUrl } from '../core/joining/relay.ts';
import { JOIN_QR_BORDER, JOIN_QR_COLORS, codeRuns, joinQrLayout, joinQrSvg } from './join-qr.ts';

/** WCAG relative luminance of a #rrggbb color (https://www.w3.org/TR/WCAG22/#dfn-relative-luminance). */
function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

const RELAY = 'https://songbird.trevorgoldsmith.dev';
const ADDRESSES = [relayJoinUrl(RELAY, 'KXPTRM'), relayJoinUrl(RELAY, 'ZZZZZZ'), relayJoinUrl('http://localhost:8787', 'ABCDEF')];

/**
 * Draws the layout as greyscale pixels the way a camera would see it, with the logo square filled
 * by `logoFill`, and reads it back with jsQR (a port of ZXing's reader).
 */
function scan(text: string, logoFill: (x: number, y: number) => boolean): string | null {
	const layout = joinQrLayout(text);
	const px = 6;
	const side = (layout.size + JOIN_QR_BORDER * 2) * px;
	const rgba = new Uint8ClampedArray(side * side * 4).fill(255);
	const { logo } = layout;
	for (let y = 0; y < layout.size; y++) {
		for (let x = 0; x < layout.size; x++) {
			const inLogo = logo && x >= logo.start && x < logo.start + logo.length && y >= logo.start && y < logo.start + logo.length;
			const dark = inLogo ? logoFill(x, y) : layout.modules[y][x];
			if (!dark) continue;
			for (let dy = 0; dy < px; dy++) {
				for (let dx = 0; dx < px; dx++) {
					const i = (((y + JOIN_QR_BORDER) * px + dy) * side + (x + JOIN_QR_BORDER) * px + dx) * 4;
					rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
				}
			}
		}
	}
	return jsQR(rgba, side, side)?.data ?? null;
}

describe('join QR code', () => {
	it.each(ADDRESSES)('leaves room for the logo in %s', (text) => {
		const layout = joinQrLayout(text);
		expect(layout.logo).not.toBeNull();
		const share = layout.logo!.length ** 2 / layout.size ** 2;
		expect(share).toBeGreaterThan(0.03);
		expect(share).toBeLessThan(0.09);
	});

	it.each(ADDRESSES)('still scans %s whatever the logo looks like', (text) => {
		expect(scan(text, () => false)).toBe(text);
		expect(scan(text, () => true)).toBe(text);
		expect(scan(text, (x, y) => (x * 7 + y * 13) % 3 === 0)).toBe(text);
	});

	it('keeps every dark color well apart from the light, so cameras still read it', () => {
		const { light, modules, eyes, eyeCenters } = JOIN_QR_COLORS;
		for (const color of [modules, eyes, eyeCenters]) expect(contrast(color, light)).toBeGreaterThan(4.5);
	});

	it('draws the name on top, the code in the middle and the room code on a ribbon', () => {
		const picture = joinQrSvg(ADDRESSES[0], 'KXPTRM');
		expect(picture.height).toBeGreaterThan(picture.width);
		expect(picture.svg).toContain('>Songbird</text>');
		expect(picture.svg).toContain('KXP<tspan');
		expect(picture.svg).toContain('url(#join-qr-ribbon)');
		expect(picture.svg).toContain('<circle');
		expect(picture.svgWithoutText).not.toContain('<text');
		expect(picture.texts.map((t) => t.runs.map((r) => r.text).join(''))).toEqual(['Songbird', 'KXP\u00b7TRM']);
	});

	it('leaves the ribbon out without a code', () => {
		const picture = joinQrSvg(ADDRESSES[0], '');
		expect(picture.svg).not.toContain('url(#join-qr-ribbon)');
		expect(picture.texts).toHaveLength(1);
	});

	it('splits a six-letter code into two halves with a faint dot', () => {
		expect(codeRuns('KXPTRM')).toEqual([
			{ text: 'KXP', opacity: 1 },
			{ text: '\u00b7', opacity: 0.55 },
			{ text: 'TRM', opacity: 1 }
		]);
		expect(codeRuns('AB')).toEqual([{ text: 'AB', opacity: 1 }]);
	});

	it('draws no logo when the middle of the code holds an alignment pattern', () => {
		// Long enough for version 7 and up, which puts an alignment pattern in the centre.
		const layout = joinQrLayout(`${RELAY}/join/KXPTRM?${'x'.repeat(80)}`);
		expect(layout.version).toBeGreaterThanOrEqual(7);
		expect(layout.logo).toBeNull();
	});
});
