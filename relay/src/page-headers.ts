/**
 * Headers every page gets (a response whose content type is HTML): the app's own pages from the
 * build, the room-code page and the waiting screen's page.
 *
 * - `frame-ancestors 'none'`: no other site can show a Songbird page inside its own page and
 *   trick a host into pressing its buttons (clickjacking,
 *   https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors).
 *   `x-frame-options: DENY` says the same to browsers that do not read it.
 * - `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`: no plugins, no `<base>` that
 *   moves the page's addresses, and forms post only to the relay.
 * - `x-content-type-options: nosniff`: a file is only ever read as the type it is served as.
 * - `referrer-policy: same-origin`: a link out (YouTube, MusicBrainz) is not told the address it
 *   was opened from.
 *
 * The policy does not limit scripts yet: the build's pages start with a script written into the
 * page, and the players use workers, audio worklets and WebAssembly, so a script policy needs
 * its own change, tried on real devices (our own choice).
 */
const PAGE_HEADERS: Record<string, string> = {
	'content-security-policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
	'x-frame-options': 'DENY',
	'x-content-type-options': 'nosniff',
	'referrer-policy': 'same-origin'
};

/** The response with the page headers when it is a page; any other response as it is. */
export function withPageHeaders(response: Response): Response {
	if (!(response.headers.get('content-type') ?? '').toLowerCase().startsWith('text/html')) return response;
	const page = new Response(response.body, response);
	for (const [name, value] of Object.entries(PAGE_HEADERS)) page.headers.set(name, value);
	return page;
}
