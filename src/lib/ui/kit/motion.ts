// How things move on every screen, in one place (thread "Stop frame drops across the app", Trevor,
// 2026-12-13). Every move here is a transform or opacity animation made with the Web Animations API,
// which the browser can run without the page's main thread
// (https://developer.chrome.com/docs/lighthouse/performance/non-composited-animations), so a busy
// frame does not stop it. Progress bars use the Fill part (Fill.svelte); work that runs every frame
// uses everyFrame (src/lib/client/frame-loop.ts). Read docs/motion.md before adding a move.
import { GLIDE_EASING, GLIDE_MS } from '#lib/core/stage/glide.ts';

export { GLIDE_EASING, GLIDE_MS };

/** Where an element was seen before the page changed: its box on screen and the scale it was drawn at. */
export interface Seen {
	box: DOMRect;
	scale: number;
}

/**
 * Glides `element` from where it was `seen` to its box now (`to`, read after the change) on the
 * glide curve, growing or shrinking from the scale it was seen at to `scaleNow` (FLIP:
 * https://aerotwist.com/blog/flip-your-animations/). Returns the animation and how far it moves
 * down (negative when up), or a null animation when it has not moved.
 */
export function glideFrom(element: Element, seen: Seen, to: DOMRect, scaleNow = 1): { animation: Animation | null; dy: number } {
	const dx = seen.box.left + seen.box.width / 2 - (to.left + to.width / 2);
	const dy = seen.box.top + seen.box.height / 2 - (to.top + to.height / 2);
	const scale = seen.scale / scaleNow;
	if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(scale - 1) < 0.005) return { animation: null, dy };
	const animation = element.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: 'none' }], {
		duration: GLIDE_MS,
		easing: GLIDE_EASING
	});
	return { animation, dy };
}

/**
 * Fades `element` out as it rises `step` px (`leaving`), or in as it rises `step` px into place, on
 * the glide curve. `from` is a transform it is seen with now, kept under the rise. A leaving element
 * keeps its last frame until it is taken away.
 */
export function rise(element: Element, leaving: boolean, step: number, from = ''): Animation {
	const away = { transform: `${from} translateY(${leaving ? -step : step}px)`, opacity: 0 };
	const here = { transform: from || 'none', opacity: 1 };
	return element.animate(leaving ? [here, away] : [away, here], { duration: GLIDE_MS, easing: GLIDE_EASING, fill: leaving ? 'forwards' : 'none' });
}
