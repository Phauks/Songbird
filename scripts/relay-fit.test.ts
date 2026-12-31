import { describe, expect, it } from 'vitest';
import { fitScript } from '../relay/src/fit';

const SMALLEST = 10.88;
const DESIGNED = 16;

/**
 * Runs the room-code page's fit script on a stand-in page, as Chrome on a phone measures one: the
 * page's box (`clientHeight`) leaves room for the browser's bars, and while they are hidden (`bars`
 * pixels) `scrollHeight` is never less than the box and that room together. `tall` is the content's
 * height at the designed size. It runs here because the relay's own tests run in Cloudflare's
 * runtime, which does not run code from text.
 */
function fitted(page: { box: number; bars: number; tall: number }): number {
	const classes = new Set<string>();
	const style = { fontSize: '' };
	const size = () => parseFloat(style.fontSize || String(DESIGNED));
	const content = () => Math.round((page.tall * size()) / DESIGNED);
	const shown = page.box + page.bars;
	const body = () => (classes.has('fitting') ? content() : Math.max(content(), shown));
	const document = {
		documentElement: {
			style,
			classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) },
			clientHeight: page.box,
			get scrollHeight() {
				return Math.max(body(), shown);
			}
		},
		body: {
			get offsetHeight() {
				return body();
			}
		},
		fonts: { ready: Promise.resolve() }
	};
	new Function('document', 'getComputedStyle', 'addEventListener', fitScript(SMALLEST))(document, () => ({ fontSize: `${size()}px` }), () => {});
	expect(classes.has('fitting')).toBe(false);
	return size();
}

describe('the room-code page fitting the screen', () => {
	it('keeps its designed size when it fits, with the browser bars shown or hidden', () => {
		expect(fitted({ box: 891, bars: 0, tall: 786 })).toBe(DESIGNED);
		expect(fitted({ box: 891, bars: 56, tall: 786 })).toBe(DESIGNED);
	});

	it('gets only as small as it needs to, the same with the bars shown or hidden', () => {
		const shown = fitted({ box: 700, bars: 0, tall: 786 });
		expect(shown).toBeLessThan(DESIGNED);
		expect(shown).toBeGreaterThan(14);
		expect(fitted({ box: 700, bars: 56, tall: 786 })).toBe(shown);
	});

	it('never gets smaller than the smallest size', () => {
		expect(fitted({ box: 300, bars: 0, tall: 786 })).toBe(SMALLEST);
	});
});
