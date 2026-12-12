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
	/** The name split into neon "tubes": when the Soundstage opens each part lights on its own. */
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
		tile: '#2a1b45',
		/** The wing that opens from the mic stem while the bird moves. Same as `--pink` in tokens.css. */
		wing: '#ff8fbf',
		/** The far wing, behind the stem, while the bird flies. */
		farWing: '#c23a78'
	}
} as const;

export type MarkRole = 'body' | 'trim' | 'ink';

/**
 * The part of the bird a shape belongs to. Logo.svelte moves the parts on their own: the head
 * tips, the beak sings, the eye closes. The stem (the mic handle) is the bird's body.
 */
export type MarkPart = 'stem' | 'head' | 'ring' | 'beak' | 'eye';

/** One shape of the mark, drawn in a 100 by 100 box. Shapes are listed back to front. */
export type MarkShape =
	| { kind: 'path'; role: MarkRole; part: MarkPart; d: string }
	| { kind: 'circle'; role: MarkRole; part: MarkPart; cx: number; cy: number; r: number };

export const MARK_VIEWBOX = '0 0 100 100';

/** Middle of the drawn shapes (they span x 22.5 to 94, y 15 to 91), for centring the mark. */
export const MARK_CENTER = { x: 58, y: 53 };

export const MARK_SHAPES: readonly MarkShape[] = [
	// Handle, tilted as if someone is holding it.
	{ kind: 'path', role: 'body', part: 'stem', d: 'M55.7 59.4 L40.5 49.6 L23.5 83.8 A5 5 0 0 0 31.9 89.2 Z' },
	// Head, which is also the mic ball.
	{ kind: 'circle', role: 'body', part: 'head', cx: 60, cy: 36, r: 21 },
	// Grille ring between head and handle.
	{ kind: 'path', role: 'trim', part: 'ring', d: 'M59.1 57.9 L40.5 46.1 L37.2 51.1 L55.8 63 Z' },
	// Beak.
	{ kind: 'path', role: 'trim', part: 'beak', d: 'M79 29 L94 36.5 L79 43 Z' },
	// Eye.
	{ kind: 'circle', role: 'ink', part: 'eye', cx: 66, cy: 31, r: 4 }
];

/**
 * The extra shapes the logo's animations use (Trevor picked them on 2026-12-12 from
 * https://claude.ai/artifact/SUdGesbowhKUXTfPuqkZKv). None of them shows when the logo is still,
 * so the icons and every still logo stay as drawn above.
 *
 * Points are in the mark's 100 by 100 box. Wings and notes reach outside it while they move.
 */
export const MARK_MOTION = {
	/** The beak as two halves that open to sing. They overlap a little so no seam shows when shut. */
	beakHalves: ['M79 29 L94 36.5 L79 37 Z', 'M79 36 L94 36.5 L79 43 Z'],
	/** Where the beak halves turn. */
	beakHinge: { x: 79, y: 36.5 },
	/** Where the head turns on the stem. */
	neck: { x: 50, y: 56 },
	/** Middle of the eye, where it closes. */
	eye: { x: 66, y: 31 },
	/**
	 * One feathered wing, drawn from its shoulder at 0,0 and reaching to the left, the way it looks
	 * fully open. The wings grow from the stem, the bird's body, never from the head (Trevor,
	 * 2026-12-12: "the wings would be on the stem of the microphone, that is the birds body").
	 */
	wing: 'M0 0 C-4 -11 -18 -18 -34 -15 C-29 -12 -27 -10 -26 -8 C-30 -7 -32 -5 -33 -3 C-27 -3 -24 -2 -22 0 C-25 1 -27 3 -28 5 C-18 6 -8 5 0 0 Z',
	/** Shoulder of the near wing, on the stem just under the ring. */
	nearShoulder: { x: 43, y: 61 },
	/** Shoulder of the far wing, behind the stem, only seen while the bird flies. */
	farShoulder: { x: 47, y: 57 },
	/** Two notes that float up from the beak while the bird sings, each drawn around 0,0. */
	notes: [
		{
			x: 96,
			y: 20,
			head: { rx: 4.4, ry: 3.3 },
			stem: { x: 3, y: -15, width: 1.8, height: 15 },
			flag: 'M4.8 -15 q6 3 4.5 10 q-1.2 -5 -4.5 -6.5 Z'
		},
		{
			x: 108,
			y: 30,
			head: { rx: 3.6, ry: 2.7 },
			stem: { x: 2.4, y: -12, width: 1.5, height: 12 },
			flag: 'M3.9 -12 q5 2.5 3.7 8 q-1 -4 -3.7 -5.2 Z'
		}
	]
} as const;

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
 * The app icon: the mark on a rounded dark tile, 1024 px square. The installed app's icons
 * (PHONE_ICONS) are made from it.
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

/**
 * A full-bleed square icon: the tile's gradient to every edge with the mark centred at `scale`.
 * Phones cut their own shape from it, so it has no rounded corners or see-through parts.
 * - Maskable (Android): the mark must sit inside the middle circle, 80% of the width across
 *   (https://web.dev/articles/maskable-icon). The mark's corners reach about 1.04 of its size
 *   from corner to corner, so 0.7 keeps it inside.
 * - iPhone home screen (apple-touch-icon): iOS rounds the corners itself and fills see-through
 *   parts with black, so the tile goes to the edges.
 */
export function squareIconSvg(scale: number, size = 512): string {
	const { ink, tile } = BRAND.colors;
	const dx = 50 - MARK_CENTER.x * scale;
	const dy = 50 - MARK_CENTER.y * scale;
	return (
		`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">` +
		`<defs><linearGradient id="tile" x1="0.2" y1="0" x2="0.8" y2="1">` +
		`<stop offset="0" stop-color="${tile}"/><stop offset="1" stop-color="${ink}"/></linearGradient></defs>` +
		`<rect width="100" height="100" fill="url(#tile)"/>` +
		`<g transform="translate(${dx.toFixed(2)} ${dy.toFixed(2)}) scale(${scale})">${markShapesSvg()}</g>` +
		`</svg>\n`
	);
}

/** The phone icons `bun run icons` writes to static/icons, by file name, with the size and the source drawing. */
export const PHONE_ICONS = {
	'icon-192.png': { size: 192, svg: () => appIconSvg() },
	'icon-512.png': { size: 512, svg: () => appIconSvg() },
	'maskable-512.png': { size: 512, svg: () => squareIconSvg(0.7) },
	'apple-touch-icon.png': { size: 180, svg: () => squareIconSvg(0.8) }
} as const;

/**
 * The web app manifest guests' phones read to put Songbird on the home screen
 * (https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Manifest). Chrome needs a
 * name, a start address, a display mode and 192 and 512 pixel icons
 * (https://web.dev/articles/install-criteria). It opens the phone page full screen. The Songbird
 * relay serves it to every phone (relay/src/home-screen.ts); the room never does.
 */
/**
 * The query the installed app opens with. Guest, host and Soundstage are one app (Trevor,
 * 2026-12-04: "Let's make it all PWA, and it should be the same PWA"), so the relay sends the
 * browser that started tonight's room to the host screen and everyone else to the guest page.
 */
export const APP_START = 'app';

export function webManifest(): string {
	const manifest = {
		id: '/',
		name: BRAND.name,
		short_name: BRAND.name,
		start_url: `/?${APP_START}`,
		scope: '/',
		display: 'standalone',
		background_color: BRAND.colors.ink,
		theme_color: BRAND.colors.ink,
		icons: [
			{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
			{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
			{ src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
		]
	};
	return `${JSON.stringify(manifest, null, '\t')}\n`;
}
