/**
 * The files that put Songbird on a guest's home screen, served by the relay itself for every
 * phone, with or without a room: the web app manifest and its icons.
 *
 * Browsers fetch a manifest without cookies unless the page asks otherwise
 * (https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/rel/manifest), and
 * the relay routes phones to a room by cookie, so a manifest passed on to the laptop never
 * arrived and Chrome could not install the page. The icon and its name belong to this address,
 * not to one night's room, so the relay answers for them (our own analysis). Both come from the
 * same source as the app's: `webManifest()` in src/lib/brand/mark.ts and the PNGs `bun run icons`
 * writes to static/icons. Wrangler bundles the PNGs as Data modules (the `rules` in wrangler.jsonc).
 */
import { webManifest } from '../../src/lib/brand/mark.ts';
import appleTouchIcon from '../../static/icons/apple-touch-icon.png';
import icon192 from '../../static/icons/icon-192.png';
import icon512 from '../../static/icons/icon-512.png';
import maskable512 from '../../static/icons/maskable-512.png';

export const MANIFEST_PATH = '/manifest.webmanifest';
export const APPLE_TOUCH_ICON_PATH = '/icons/apple-touch-icon.png';

const ICONS: Record<string, ArrayBuffer> = {
	[APPLE_TOUCH_ICON_PATH]: appleTouchIcon,
	'/icons/icon-192.png': icon192,
	'/icons/icon-512.png': icon512,
	'/icons/maskable-512.png': maskable512
};

/** A day: a new icon reaches phones by the next night, and most loads never reach the Worker. */
const DAY = 60 * 60 * 24;

/** The manifest or an icon, or null when the path is neither. */
export function homeScreenResponse(pathname: string): Response | null {
	const headers = { 'cache-control': `public, max-age=${DAY}` };
	if (pathname === MANIFEST_PATH) return new Response(webManifest(), { headers: { ...headers, 'content-type': 'application/manifest+json' } });
	const icon = ICONS[pathname];
	return icon ? new Response(icon, { headers: { ...headers, 'content-type': 'image/png' } }) : null;
}
