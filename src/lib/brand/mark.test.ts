import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appIconSvg, BRAND, MARK_SHAPES, markSvg } from './mark';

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
});
