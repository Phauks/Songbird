import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Checks the logo's animations against the motion rules in docs/motion.md, by reading the
 * keyframes in Logo.svelte. Trevor's rule (2026-12-04): nothing flashes or pulses brightness on
 * a screen people stare at. WCAG 2.3.1 counts a flash as a pair of opposing changes in brightness
 * of 10% or more, and allows at most three in any second
 * (https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html). We hold
 * the logo to stricter limits of our own: the name may only brighten, and nothing else may change
 * brightness back and forth more than once in any second.
 */

const SOURCE = readFileSync('src/lib/brand/Logo.svelte', 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

/** WCAG relative luminance of a #rrggbb colour (https://www.w3.org/TR/WCAG22/#dfn-relative-luminance). */
function luminance(hex: string): number {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The custom properties set on the logo, such as --lit, by name. */
const VARIABLES = new Map([...STYLE.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})\s*;/gi)].map(([, name, value]) => [name, value]));

type Stop = { at: number; props: Map<string, string> };

/** Every @keyframes block: its stops in time order, each with its properties. */
function keyframes(): Map<string, Stop[]> {
	const found = new Map<string, Stop[]>();
	for (const [, name, body] of STYLE.matchAll(/@keyframes ([\w-]+) \{([\s\S]*?)\n\t\}/g)) {
		const stops: Stop[] = [];
		for (const [, selectors, block] of body.matchAll(/([\d%,\s\w]+?)\s*\{([^}]*)\}/g)) {
			const props = new Map([...block.matchAll(/([\w-]+):\s*([^;]+);/g)].map(([, prop, value]) => [prop, value.trim()]));
			for (const selector of selectors.split(',').map((s) => s.trim())) {
				const at = selector === 'from' ? 0 : selector === 'to' ? 100 : parseFloat(selector);
				stops.push({ at, props });
			}
		}
		found.set(name, stops.sort((a, b) => a.at - b.at));
	}
	return found;
}

/** How long each animation runs, in seconds, from the animation declarations that name it. */
function durations(): Map<string, number> {
	const found = new Map<string, number>();
	for (const [, name, seconds] of STYLE.matchAll(/animation:\s*([\w-]+)\s+([\d.]+)s/g)) {
		found.set(name, Math.min(found.get(name) ?? Infinity, Number(seconds)));
	}
	return found;
}

/** A property's brightness at each stop that sets it: luminance for colour, the value for opacity. */
function brightness(stops: Stop[], prop: 'color' | 'opacity'): { at: number; level: number }[] {
	return stops.flatMap(({ at, props }) => {
		const value = props.get(prop);
		if (value === undefined) return [];
		if (prop === 'opacity') return [{ at, level: Number(value) }];
		const hex = value.startsWith('var(') ? VARIABLES.get(value.slice(4, -1)) : value;
		if (!hex) throw new Error(`Unknown colour ${value}`);
		return [{ at, level: luminance(hex) }];
	});
}

/** Times, in seconds, at which the brightness starts going the other way by 10% or more. */
function turns(levels: { at: number; level: number }[], seconds: number): number[] {
	const times: number[] = [];
	let direction = 0;
	let from = levels[0]?.level ?? 0;
	for (const { at, level } of levels) {
		const change = level - from;
		if (Math.abs(change) < 0.1) continue;
		if (Math.sign(change) !== direction) {
			times.push((at / 100) * seconds);
			direction = Math.sign(change);
		}
		from = level;
	}
	return times;
}

/** The most flashes (pairs of opposing changes) in any one second. */
function flashesPerSecond(times: number[]): number {
	return Math.max(0, ...times.map((start) => Math.floor(times.filter((t) => t >= start && t < start + 1).length / 2)));
}

describe('logo motion', () => {
	const all = keyframes();
	const lengths = durations();

	it('finds the animations it checks', () => {
		expect([...all.keys()]).toEqual(expect.arrayContaining(['fly', 'flap', 'tube-on', 'tip', 'rise', 'droop', 'shut']));
		for (const name of all.keys()) expect(lengths.get(name), name).toBeGreaterThan(0);
	});

	it('only ever brightens the name, never blinks it', () => {
		for (const [name, stops] of all) {
			const levels = brightness(stops, 'color');
			expect(turns(levels, lengths.get(name)!).length, name).toBeLessThanOrEqual(1);
		}
	});

	it('changes nothing back and forth more than once a second', () => {
		for (const [name, stops] of all) {
			for (const prop of ['color', 'opacity'] as const) {
				const times = turns(brightness(stops, prop), lengths.get(name)!);
				expect(flashesPerSecond(times), `${name} ${prop}`).toBeLessThanOrEqual(1);
			}
		}
	});

	it('plays each animation once, with no loops', () => {
		expect(STYLE).not.toMatch(/infinite/);
	});

	it('stops moving for reduced motion, from the system or the screen', () => {
		expect(STYLE).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
		expect(STYLE).toMatch(/\.still \*/);
	});

	it('would catch a blinking sign', () => {
		// Today's buzz before 2026-12-12: "bird" went off and on twice within 0.4 of a second.
		const blink = [
			{ at: 91, level: 1 },
			{ at: 92, level: 0 },
			{ at: 93, level: 1 },
			{ at: 94, level: 0 },
			{ at: 95, level: 1 }
		];
		expect(flashesPerSecond(turns(blink, 11))).toBe(2);
	});
});
