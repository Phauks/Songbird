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

/** Light and dark of the code: the same pair the join QR has used since the approved stage mockup. */
export const JOIN_QR_COLORS = { light: '#f6f0ff', dark: '#1d1230' } as const;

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

/** Dark modules as one path, one run of neighbours per piece, offset by the quiet zone. */
function modulesPath(modules: boolean[][], offset: number): string {
	let d = '';
	modules.forEach((row, y) => {
		let x = 0;
		while (x < row.length) {
			if (!row[x]) {
				x++;
				continue;
			}
			const from = x;
			while (x < row.length && row[x]) x++;
			d += `M${from + offset} ${y + offset}h${x - from}v1h${from - x}z`;
		}
	});
	return d;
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
export function joinQrSvg(text: string, code: string): JoinQrPicture {
	const layout = joinQrLayout(text);
	const { light, dark } = JOIN_QR_COLORS;
	const width = layout.size + JOIN_QR_BORDER * 2;
	const fontSize = +(width * CAPTION_SHARE).toFixed(2);
	const caption = code ? Math.round(fontSize * 1.45) : 0;
	const height = width + caption;
	const parts = [
		`<rect width="${width}" height="${height}" rx="${(width * 0.06).toFixed(2)}" fill="${light}"/>`,
		`<path fill="${dark}" shape-rendering="crispEdges" d="${modulesPath(layout.modules, JOIN_QR_BORDER)}"/>`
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
			`<text x="${(width / 2 + fontSize * 0.06).toFixed(2)}" y="${(width + caption * 0.62).toFixed(2)}" text-anchor="middle" dominant-baseline="middle" fill="${dark}" ` +
				`font-family="'Space Grotesk', system-ui, sans-serif" font-weight="700" font-size="${fontSize}" letter-spacing="${(fontSize * 0.12).toFixed(2)}">${escapeXml(code)}</text>`
		);
	}
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${parts.join('')}</svg>`;
	return { svg, width, height };
}
