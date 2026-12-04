/**
 * The two fonts the room-code page uses, served by the relay itself so phones never fetch them
 * from another site: Atkinson Hyperlegible (the app's body font) and Pacifico (the logo's name).
 * Both are SIL OFL 1.1, from the same @fontsource packages as the app (THIRD_PARTY_NOTICES.md).
 * Wrangler bundles the files as Data modules (the `rules` in wrangler.jsonc).
 */
import atkinson400 from '@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-400-normal.woff2';
import atkinson700 from '@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-700-normal.woff2';
import pacifico400 from '@fontsource/pacifico/files/pacifico-latin-400-normal.woff2';

export const FONT_PATH = '/_relay/fonts/';

const FONTS: Record<string, ArrayBuffer> = {
	'atkinson-400.woff2': atkinson400,
	'atkinson-700.woff2': atkinson700,
	'pacifico-400.woff2': pacifico400
};

/** A font file, or null when the path is not one of them. Kept a year: the names never change contents. */
export function fontResponse(pathname: string): Response | null {
	if (!pathname.startsWith(FONT_PATH)) return null;
	const font = FONTS[pathname.slice(FONT_PATH.length)];
	if (!font) return null;
	return new Response(font, { headers: { 'content-type': 'font/woff2', 'cache-control': 'public, max-age=31536000, immutable' } });
}
