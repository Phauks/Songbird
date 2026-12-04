import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appIconSvg, BRAND, MARK_SHAPES, markSvg, PHONE_ICONS, webManifest } from './mark';

describe('logo', () => {
	it('splits the name into parts that spell it', () => {
		expect(BRAND.nameParts.join('')).toBe(BRAND.name);
	});

	it('draws every shape inside its 100 by 100 box', () => {
		for (const shape of MARK_SHAPES) {
			const numbers =
				shape.kind === 'circle'
					? [shape.cx - shape.r, shape.cy - shape.r, shape.cx + shape.r, shape.cy + shape.r]
					: (shape.d.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
			for (const n of numbers) {
				expect(n).toBeGreaterThanOrEqual(0);
				expect(n).toBeLessThanOrEqual(100);
			}
		}
	});

	// The icon files are made by `bun run icons`. If these fail, the logo in mark.ts changed
	// and the icons were not rebuilt.
	it('matches the committed app icon source', () => {
		expect(readFileSync('src-tauri/icons/app-icon.svg', 'utf8')).toBe(appIconSvg());
	});

	it('matches the committed favicon', () => {
		expect(readFileSync('static/favicon.svg', 'utf8')).toBe(markSvg());
	});

	it('matches the committed web app manifest', () => {
		expect(readFileSync('static/manifest.webmanifest', 'utf8')).toBe(webManifest());
	});

	it('has every phone icon the manifest names, at its size', () => {
		const manifest = JSON.parse(webManifest()) as { icons: { src: string; sizes: string }[] };
		for (const icon of manifest.icons) {
			const file = icon.src.replace(/^\//, '');
			expect(Object.keys(PHONE_ICONS)).toContain(file.replace(/^icons\//, ''));
			expect(pngSize(`static/${file}`)).toBe(icon.sizes);
		}
		for (const [file, icon] of Object.entries(PHONE_ICONS)) {
			expect(pngSize(`static/icons/${file}`)).toBe(`${icon.size}x${icon.size}`);
		}
	});
});

/** Width and height from a PNG's IHDR chunk (https://www.w3.org/TR/png-3/#11IHDR). */
function pngSize(path: string): string {
	const bytes = readFileSync(path);
	expect(bytes.subarray(1, 4).toString('ascii')).toBe('PNG');
	return `${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`;
}
