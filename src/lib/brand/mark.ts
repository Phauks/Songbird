/**
 * The Songbird logo, in one place. Trevor picked the "mic bird" (B1) on 2026-12-03, with the
 * neon sign's script name: the bird's head is the microphone ball and the gold band is the
 * grille ring. The logo is the one custom drawing in the app; every other symbol comes from
 * Lucide (see `src/lib/ui/icons.ts`).
 *
 * To change the logo, edit this file and run `bun run icons`. That rebuilds the app icons,
 * the favicon and the source SVG from it, and `mark.test.ts` fails until you do.
 * See docs/brand.md.
 */

export const BRAND = {
	name: 'Songbird',
	/** The name split into neon "tubes": in the flicker animation each part lights on its own. */
	nameParts: ['Song', 'bird'],
	caption: 'Sing Your Heart Out',
	colors: {
		/** The bird and the mic handle. Same pink as `--accent` in app.css. */
		body: '#ff4f9a',
		/** Beak and grille ring. Same gold as `--gold` in app.css. */
		trim: '#ffd166',
		/** The eye, and the app icon's background. Same as `--bg` in app.css. */
		ink: '#120a1f',
		/** Top-left of the app icon's background gradient. */
		tile: '#2a1b45'
	}
} as const;

export type MarkRole = 'body' | 'trim' | 'ink';

/** One shape of the mark, drawn in a 100 by 100 box. Shapes are listed back to front. */
export type MarkShape =
	| { kind: 'path'; role: MarkRole; d: string }
	| { kind: 'circle'; role: MarkRole; cx: number; cy: number; r: number };

export const MARK_VIEWBOX = '0 0 100 100';

/** Middle of the drawn shapes (they span x 22.5 to 94, y 15 to 91), for centring the mark. */
export const MARK_CENTER = { x: 58, y: 53 };

export const MARK_SHAPES: readonly MarkShape[] = [
	// Handle, tilted as if someone is holding it.
	{ kind: 'path', role: 'body', d: 'M55.7 59.4 L40.5 49.6 L23.5 83.8 A5 5 0 0 0 31.9 89.2 Z' },
	// Head, which is also the mic ball.
	{ kind: 'circle', role: 'body', cx: 60, cy: 36, r: 21 },
	// Grille ring between head and handle.
	{ kind: 'path', role: 'trim', d: 'M59.1 57.9 L40.5 46.1 L37.2 51.1 L55.8 63 Z' },
	// Beak.
	{ kind: 'path', role: 'trim', d: 'M79 29 L94 36.5 L79 43 Z' },
	// Eye.
	{ kind: 'circle', role: 'ink', cx: 66, cy: 31, r: 4 }
];

export type MarkColors = Record<MarkRole, string>;

const defaultColors: MarkColors = {
	body: BRAND.colors.body,
	trim: BRAND.colors.trim,
	ink: BRAND.colors.ink
};

/** The mark's shapes as SVG elements, without the outer `<svg>`. */
export function markShapesSvg(colors: MarkColors = defaultColors): string {
	return MARK_SHAPES.map((s) =>
		s.kind === 'path'
			? `<path fill="${colors[s.role]}" d="${s.d}"/>`
			: `<circle fill="${colors[s.role]}" cx="${s.cx}" cy="${s.cy}" r="${s.r}"/>`
	).join('');
}

/** The bare mark as a standalone SVG file, used for the favicon. */
export function markSvg(colors: MarkColors = defaultColors): string {
	return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}">${markShapesSvg(colors)}</svg>\n`;
}

/**
 * The app icon: the mark on a rounded dark tile, 1024 px square. `tauri icon` turns this one
 * file into every size the desktop app needs.
 */
export function appIconSvg(): string {
	const { ink, tile } = BRAND.colors;
	// The tile fills the square with a corner radius of 22.5%; the mark is centred at 90% size.
	const scale = 0.9;
	const dx = 50 - MARK_CENTER.x * scale;
	const dy = 50 - MARK_CENTER.y * scale;
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 100 100">` +
		`<defs><linearGradient id="tile" x1="0.2" y1="0" x2="0.8" y2="1">` +
		`<stop offset="0" stop-color="${tile}"/><stop offset="1" stop-color="${ink}"/></linearGradient></defs>` +
		`<rect width="100" height="100" rx="22.5" fill="url(#tile)"/>` +
		`<g transform="translate(${dx.toFixed(2)} ${dy.toFixed(2)}) scale(${scale})">${markShapesSvg()}</g>` +
		`</svg>\n`
	);
}
