/**
 * Draws the album glow look (src/lib/core/stage/glow.ts) on one small canvas that is stretched over
 * the stage, in place of three blurred CSS blobs, each its own stage-sized layer.
 *
 * Each blob is blurred once, into its own small picture, and each redraw only places the pictures:
 * blurring on every redraw took most of a slowed processor in our test (Chromium with the
 * processor slowed 4x drew 12 frames a second instead of 60). Scaling a blurred picture is what the
 * CSS did too: a filter is applied before the element's transform
 * (https://drafts.fxtf.org/filter-effects/#FilterProperty).
 */
import { GLOW_BLOBS, GLOW_BLUR, glowAt, GLOW_SHRINK } from '#lib/core/stage/glow.ts';

/**
 * Stage pixels drawn past each edge, so a blob partly off the stage blurs as it did as a CSS
 * element, from its whole shape: three times the largest blur (140 px grown by 15%), our own margin.
 */
export const GLOW_MARGIN = 480;

/** Whether this browser can blur on a canvas (`CanvasRenderingContext2D.filter`; Safari has it from 18). */
export function canvasCanBlur(): boolean {
	return typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;
}

/** The canvas size in its own pixels for a stage this many stage pixels wide and high. */
export function glowCanvasSize(width: number, height: number): { width: number; height: number } {
	return { width: Math.ceil((width + 2 * GLOW_MARGIN) / GLOW_SHRINK), height: Math.ceil((height + 2 * GLOW_MARGIN) / GLOW_SHRINK) };
}

export interface GlowScene {
	/** The stage's size in stage pixels. */
	width: number;
	height: number;
	/** Seconds since the look started. */
	seconds: number;
	still: boolean;
	colors: readonly [string, string];
	/** The stage's own colour under everything. */
	background: string;
	/** The song's art, drawn blurred under the blobs once it has loaded. */
	art: HTMLImageElement | null;
}

/** A blurred blob, drawn once: `pad` canvas pixels of blur around its box on every side. */
interface Sprite {
	image: HTMLCanvasElement;
	pad: number;
}

function canvas(width: number, height: number): HTMLCanvasElement {
	const out = document.createElement('canvas');
	out.width = Math.max(1, Math.ceil(width));
	out.height = Math.max(1, Math.ceil(height));
	return out;
}

/** Draws the glow as the CSS look had it: the art (blur 90 px, saturate 1.3, 45%) and the blobs. */
export class GlowPainter {
	#key = '';
	#base: HTMLCanvasElement | null = null;
	#sprites: Sprite[] = [];

	/** The parts that only change with the colours, size or art: blurred once. */
	#prepare(scene: GlowScene): void {
		const art = scene.art && scene.art.complete && scene.art.naturalWidth > 0 ? scene.art : null;
		const key = `${scene.width}x${scene.height} ${scene.colors.join(' ')} ${scene.background} ${art?.src ?? ''}`;
		if (key === this.#key) return;
		this.#key = key;
		const k = GLOW_SHRINK;
		const { width: w, height: h } = scene;
		const size = glowCanvasSize(w, h);
		const base = canvas(size.width, size.height);
		const ctx = base.getContext('2d', { alpha: false });
		if (!ctx) return;
		ctx.fillStyle = scene.background;
		ctx.fillRect(0, 0, base.width, base.height);
		if (art) {
			// `.glow img`: inset -10%, object-fit cover.
			const box = { x: -0.1 * w, y: -0.1 * h, w: 1.2 * w, h: 1.2 * h };
			const cover = Math.max(box.w / art.naturalWidth, box.h / art.naturalHeight);
			const sw = box.w / cover;
			const sh = box.h / cover;
			ctx.filter = `blur(${90 / k}px) saturate(1.3)`;
			ctx.globalAlpha = 0.45;
			const at = (v: number) => (v + GLOW_MARGIN) / k;
			ctx.drawImage(art, (art.naturalWidth - sw) / 2, (art.naturalHeight - sh) / 2, sw, sh, at(box.x), at(box.y), box.w / k, box.h / k);
		}
		this.#base = base;
		// Each blob as it stands before it drifts, blurred: 3 times the blur around it.
		const pad = Math.ceil((3 * GLOW_BLUR) / k);
		this.#sprites = GLOW_BLOBS.map((blob) => {
			const bw = (blob.width * w) / k;
			const bh = (blob.height * h) / k;
			const image = canvas(bw + 2 * pad, bh + 2 * pad);
			const sprite = image.getContext('2d');
			if (sprite) {
				sprite.filter = `blur(${GLOW_BLUR / k}px)`;
				sprite.fillStyle = scene.colors[blob.color];
				sprite.beginPath();
				sprite.ellipse(image.width / 2, image.height / 2, bw / 2, bh / 2, 0, 0, Math.PI * 2);
				sprite.fill();
			}
			return { image, pad };
		});
	}

	draw(ctx: CanvasRenderingContext2D, scene: GlowScene): void {
		this.#prepare(scene);
		if (!this.#base) return;
		const k = GLOW_SHRINK;
		ctx.globalAlpha = 1;
		ctx.drawImage(this.#base, 0, 0);
		glowAt(scene.seconds, scene.still).forEach((blob, i) => {
			const sprite = this.#sprites[i];
			if (!sprite) return;
			// The sprite's box grows with the blob, blur and all, as the CSS transform scaled the blurred element.
			const grow = blob.blur / GLOW_BLUR;
			const sw = sprite.image.width * grow;
			const sh = sprite.image.height * grow;
			const cx = (blob.x * scene.width + GLOW_MARGIN) / k;
			const cy = (blob.y * scene.height + GLOW_MARGIN) / k;
			ctx.globalAlpha = blob.opacity;
			ctx.drawImage(sprite.image, cx - sw / 2, cy - sh / 2, sw, sh);
		});
		ctx.globalAlpha = 1;
	}
}
