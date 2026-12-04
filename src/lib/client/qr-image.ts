/**
 * Turns the join QR picture (`joinQrSvg`) into a PNG file to share or save. The SVG is drawn onto
 * a canvas through an image, the usual way to rasterise an SVG in a browser
 * ([MDN: drawing SVG on a canvas](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Drawing_DOM_objects_into_a_canvas)).
 * Fonts the page loaded are not available inside an SVG image, so the room code falls back to the
 * phone's own sans-serif font in the file.
 */
import { joinQrSvg } from '#lib/brand/join-qr.ts';

/** Width of the shared picture in pixels: sharp in a chat and still small (about 20 KB). */
const WIDTH = 900;

export async function joinQrPng(text: string, code: string): Promise<File> {
	const picture = joinQrSvg(text, code);
	const height = Math.round((WIDTH * picture.height) / picture.width);
	const image = new Image(WIDTH, height);
	image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(picture.svg)}`;
	await image.decode();
	const canvas = document.createElement('canvas');
	canvas.width = WIDTH;
	canvas.height = height;
	const context = canvas.getContext('2d');
	if (!context) throw new Error('No canvas');
	context.drawImage(image, 0, 0, WIDTH, height);
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
	if (!blob) throw new Error('No image');
	return new File([blob], `songbird-${code || 'room'}.png`, { type: 'image/png' });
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
