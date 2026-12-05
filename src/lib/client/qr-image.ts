/**
 * Turns the join QR picture (`joinQrSvg`) into a PNG file to share or save. The shapes are drawn
 * onto a canvas through an image, the usual way to rasterise an SVG in a browser
 * ([MDN: drawing SVG on a canvas](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Drawing_DOM_objects_into_a_canvas)).
 * An SVG drawn as an image cannot use the page's fonts, so the name and room code are drawn on the
 * canvas afterwards with the fonts the page loaded (Pacifico and Space Grotesk).
 */
import { joinQrSvg, type JoinQrText } from '#lib/brand/join-qr.ts';

/** Width of the shared picture in pixels: sharp in a chat and still small (about 250 KB). */
const WIDTH = 900;

function cssFont(t: JoinQrText, scale: number): string {
	return `${t.weight} ${(t.size * scale).toFixed(1)}px ${t.family}`;
}

function drawText(context: CanvasRenderingContext2D, t: JoinQrText, scale: number) {
	context.font = cssFont(t, scale);
	context.fillStyle = t.fill;
	context.textBaseline = 'middle';
	context.textAlign = 'left';
	const spacing = t.size * t.spacing * scale;
	context.letterSpacing = `${spacing}px`;
	const widths = t.runs.map((r) => context.measureText(r.text).width);
	let x = t.x * scale - widths.reduce((a, b) => a + b, 0) / 2 + spacing / 2;
	t.runs.forEach((run, i) => {
		context.globalAlpha = run.opacity;
		context.fillText(run.text, x, t.y * scale);
		x += widths[i];
	});
	context.globalAlpha = 1;
}

export async function joinQrPng(text: string, code: string): Promise<File> {
	const picture = joinQrSvg(text, code);
	const scale = WIDTH / picture.width;
	const height = Math.round(picture.height * scale);
	const image = new Image(WIDTH, height);
	image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture.svgWithoutText)}`;
	await Promise.all([image.decode(), ...picture.texts.map((t) => document.fonts.load(cssFont(t, scale), t.runs.map((r) => r.text).join('')))]);
	const canvas = document.createElement('canvas');
	canvas.width = WIDTH;
	canvas.height = height;
	const context = canvas.getContext('2d');
	if (!context) throw new Error('No canvas');
	context.drawImage(image, 0, 0, WIDTH, height);
	for (const t of picture.texts) drawText(context, t, scale);
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
	if (!blob) throw new Error('No image');
	return new File([blob], `songbird-${code.replace(/[^A-Za-z]/g, '') || 'room'}.png`, { type: 'image/png' });
}

type ShareNavigator = Pick<Navigator, 'share'> & { canShare?: Navigator['canShare'] };

/**
 * Which kind of sharing this browser offers: the picture and link together (most phones), the link
 * only (some desktop browsers), or none, when the screen offers Download image instead. Firefox
 * on computers and Chrome on Linux have no `navigator.share`
 * ([MDN browser support](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/share#browser_compatibility)).
 */
export function shareWay(nav: Partial<ShareNavigator>, file: File | null): 'picture' | 'link' | 'none' {
	if (typeof nav.share !== 'function') return 'none';
	if (file && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) return 'picture';
	return 'link';
}
