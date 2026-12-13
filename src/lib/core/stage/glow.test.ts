import { describe, expect, it } from 'vitest';
import { cubicBezier, driftAt, easeInOut, GLOW_BLOBS, GLOW_BLUR, glowAt } from './glow.ts';

describe('glow', () => {
	it('eases like CSS ease-in-out', () => {
		expect(easeInOut(0)).toBe(0);
		expect(easeInOut(1)).toBe(1);
		expect(easeInOut(0.5)).toBeCloseTo(0.5, 4);
		expect(easeInOut(0.25)).toBeLessThan(0.25);
		expect(cubicBezier(0, 0, 1, 1, 0.3)).toBeCloseTo(0.3, 4);
	});

	it('drifts there and back, the reversed blob from its far end', () => {
		const a = GLOW_BLOBS[0];
		expect(driftAt(a, 0)).toBe(0);
		expect(driftAt(a, a.seconds)).toBeCloseTo(1);
		expect(driftAt(a, a.seconds * 1.5)).toBeCloseTo(0.5);
		expect(driftAt(a, a.seconds * 2)).toBeCloseTo(0);
		const b = GLOW_BLOBS[1];
		expect(driftAt(b, 0)).toBe(1);
		expect(driftAt(b, b.seconds)).toBeCloseTo(0);
	});

	it('places each blob where its CSS box and transform put it', () => {
		const [a] = glowAt(0);
		expect(a.x).toBeCloseTo(-0.08 + 0.26);
		expect(a.y).toBeCloseTo(-0.18 + 0.46);
		expect(a.rx).toBeCloseTo(0.26);
		expect(a.blur).toBe(GLOW_BLUR);
		const [far] = glowAt(GLOW_BLOBS[0].seconds);
		expect(far.x).toBeCloseTo(0.18 + 0.06 * 0.52);
		expect(far.rx).toBeCloseTo(0.26 * 1.15);
		expect(far.blur).toBeCloseTo(GLOW_BLUR * 1.15);
		// `.b` sits 5% past the right edge (right: -5%) and starts at the far end of its drift.
		const b = glowAt(0)[1];
		expect(b.x).toBeCloseTo(1.05 - 0.28 + 0.06 * 0.56);
		expect(b.y).toBeCloseTo(0.24 + 0.42 + 0.08 * 0.84);
		// `.c` hangs 34% below the bottom (bottom: -34%).
		expect(glowAt(0)[2].y).toBeCloseTo(1.34 - 0.29);
	});

	it('holds every blob unmoved when still', () => {
		for (const blob of glowAt(30, true)) expect(blob.blur).toBe(GLOW_BLUR);
	});
});
