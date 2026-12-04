/**
 * The join QR code as one picture: the QR code with the Songbird mark in the middle and the room
 * code written under it (Trevor, 2026-12-04: "generated qr code for songbird should include the
 * songbird logo and the code number in it as well"). The stage, the host screen and the shared
 * image all draw this same SVG.
 *
 * The code uses the highest error correction, level H, which still reads with up to 30% of its
 * codewords lost ([ISO/IEC 18004 levels, as listed by uqr](https://github.com/unjs/uqr#api)).
 * The mark covers about 7% of the modules, all of them data modules, so finder, timing and
 * alignment patterns are never hidden. `join-qr.test.ts` decodes the code with the whole logo area
 * painted dark and painted light.
 */
import { encode } from 'uqr';
import { MARK_CENTER, markShapesSvg } from './mark.ts';

/** QR module types from uqr's `QrCodeDataType`: 0 is a data or error correction module. */
const DATA_MODULE = 0;

/**
 * Colors of the code (Trevor, 2026-12-04: "color the QR code in the same colors"). The light is the
 * one the join QR has used since the approved stage mockup. The modules and corner squares use a
 * deep shade of the logo's pink: the logo pink itself (`BRAND.colors.body`) has only about 2.8:1
 * contrast with the light, and in our tests jsQR could not read it below 300 px wide, while this
 * shade has about 7:1 (WCAG contrast formula, https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio)
 * and reads at every size we tried. Our own measurement; `join-qr.test.ts` keeps it above 4.5:1.
 */
export type JoinQrColors = { light: string; modules: string; eyes: string; eyeCenters: string; caption: string };
const DEEP_PINK = '#a0124a';
export const JOIN_QR_COLORS: JoinQrColors = { light: '#f6f0ff', modules: DEEP_PINK, eyes: DEEP_PINK, eyeCenters: DEEP_PINK, caption: '#1d1230' };

/** Side of a finder pattern (the three corner squares), in modules. */
const EYE = 7;

/** Quiet zone around the code, in modules. */
export const JOIN_QR_BORDER = 2;
/** Share of the code's width the logo area takes. */
const LOGO_SHARE = 0.27;
/** Room code text size, as a share of the picture's width. */
const CAPTION_SHARE = 0.15;
/** Height of the mark's drawn shapes in its 100 by 100 box (y 15 to 91, see `MARK_CENTER`). */
const MARK_HEIGHT = 76;

export type JoinQrLayout = {
	/** Dark (true) and light modules, with the logo area cleared. */
	modules: boolean[][];
	/** Modules across one side of the code. */
	size: number;
	version: number;
	/** The cleared square in the middle, in module positions, or null when no logo fits. */
	logo: { start: number; length: number } | null;
};

/**
 * Encodes the join address at level H and clears a square in the middle for the mark. The square
 * is an odd number of modules so it sits exactly in the centre, and it is only cleared when every
 * module under it is a data module; otherwise (a very long address whose centre holds an alignment
 * pattern) the code is drawn without the mark rather than risk it not scanning.
 */
export function joinQrLayout(text: string): JoinQrLayout {
	const qr = encode(text, { ecc: 'H', border: 0 });
	const size = qr.size;
	let length = Math.max(3, Math.round(size * LOGO_SHARE));
	if (length % 2 === 0) length -= 1;
	const start = (size - length) / 2;
	const area = qr.types.slice(start, start + length).flatMap((row) => row.slice(start, start + length));
	const fits = area.every((type) => type === DATA_MODULE);
	const modules = qr.data.map((row, y) =>
		row.map((dark, x) => (fits && x >= start && x < start + length && y >= start && y < start + length ? false : dark))
	);
	return { modules, size, version: qr.version, logo: fits ? { start, length } : null };
}

/** Top-left corners of the three finder patterns, in module positions. */
function eyeCorners(size: number): [number, number][] {
	return [
		[0, 0],
		[size - EYE, 0],
		[0, size - EYE]
	];
}

function inEye(x: number, y: number, size: number): boolean {
	return eyeCorners(size).some(([ex, ey]) => x >= ex && x < ex + EYE && y >= ey && y < ey + EYE);
}

/**
 * Dark modules outside the finder patterns as one path, one run of neighbours per piece, offset by
 * the quiet zone. The finder patterns are drawn on their own (`eyesSvg`).
 */
function modulesPath(modules: boolean[][], offset: number): string {
	let d = '';
	const size = modules.length;
	modules.forEach((row, y) => {
		let x = 0;
		while (x < row.length) {
			if (!row[x] || inEye(x, y, size)) {
				x++;
				continue;
			}
			const from = x;
			while (x < row.length && row[x] && !inEye(x, y, size)) x++;
			d += `M${from + offset} ${y + offset}h${x - from}v1h${from - x}z`;
		}
	});
	return d;
}

/**
 * The three finder patterns with slightly rounded corners: a 7-module ring, a light gap and a
 * 3-module centre, the same proportions as square ones (1:1:3:1:1), which is what readers look for.
 */
function eyesSvg(size: number, offset: number, colors: JoinQrColors): string {
	return eyeCorners(size)
		.map(([ex, ey]) => {
			const x = ex + offset;
			const y = ey + offset;
			return (
				`<rect x="${x}" y="${y}" width="7" height="7" rx="1.6" fill="${colors.eyes}"/>` +
				`<rect x="${x + 1}" y="${y + 1}" width="5" height="5" rx="0.9" fill="${colors.light}"/>` +
				`<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="0.7" fill="${colors.eyeCenters}"/>`
			);
		})
		.join('');
}

function escapeXml(text: string): string {
	return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export type JoinQrPicture = {
	svg: string;
	/** Width and height in modules; the picture keeps this shape at any size. */
	width: number;
	height: number;
};

/**
 * The whole picture: rounded light card, QR code, mark in the middle, room code underneath.
 * `code` is the room code as shown on screens (letters are never translated); leave it empty to
 * draw the code without a caption.
 */
export function joinQrSvg(text: string, code: string, colors: JoinQrColors = JOIN_QR_COLORS): JoinQrPicture {
	const layout = joinQrLayout(text);
	const { light } = colors;
	const width = layout.size + JOIN_QR_BORDER * 2;
	const fontSize = +(width * CAPTION_SHARE).toFixed(2);
	const caption = code ? Math.round(fontSize * 1.45) : 0;
	const height = width + caption;
	const parts = [
		`<rect width="${width}" height="${height}" rx="${(width * 0.06).toFixed(2)}" fill="${light}"/>`,
		`<path fill="${colors.modules}" shape-rendering="crispEdges" d="${modulesPath(layout.modules, JOIN_QR_BORDER)}"/>`,
		eyesSvg(layout.size, JOIN_QR_BORDER, colors)
	];
	if (layout.logo) {
		const box = layout.logo.length;
		const at = layout.logo.start + JOIN_QR_BORDER;
		const scale = (box - 1) / MARK_HEIGHT;
		const cx = at + box / 2;
		parts.push(
			`<rect x="${at + 0.2}" y="${at + 0.2}" width="${box - 0.4}" height="${box - 0.4}" rx="${(box * 0.22).toFixed(2)}" fill="${light}"/>`,
			`<g transform="translate(${cx} ${cx}) scale(${scale.toFixed(4)}) translate(${-MARK_CENTER.x} ${-MARK_CENTER.y})">${markShapesSvg()}</g>`
		);
	}
	if (code) {
		parts.push(
			`<text x="${(width / 2 + fontSize * 0.06).toFixed(2)}" y="${(width + caption * 0.62).toFixed(2)}" text-anchor="middle" dominant-baseline="middle" fill="${colors.caption}" ` +
				`font-family="'Space Grotesk', system-ui, sans-serif" font-weight="700" font-size="${fontSize}" letter-spacing="${(fontSize * 0.12).toFixed(2)}">${escapeXml(code)}</text>`
		);
	}
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`;
	return { svg, width, height };
}
