/**
 * When guests may keep Songbird on their phone's home screen (Trevor, 2026-12-03: "allow
 * non-host to be PWA"; he picked option A, the named tunnel's fixed address, in the proposal at
 * https://claude.ai/artifact/UjUhCURQH7oqgBwmgL6B5y).
 *
 * A home screen icon belongs to one address (origin), and so does what the phone remembers, such
 * as the guest's name. Installing also needs https (a secure context), which the Wi-Fi address
 * does not have (https://web.dev/articles/install-criteria,
 * https://developer.mozilla.org/en-US/docs/Web/Security/Secure_contexts). A Quick Tunnel gets a
 * new address every start (https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/),
 * so its icon would be dead the next night. That leaves the relay's address and a named tunnel's
 * hostname: without one of them, nothing here offers an install (docs/phones.md, "Wi-Fi only rooms").
 */

/** Lowercase host name without a port or a trailing dot. */
export function hostName(host: string | null | undefined): string {
	if (!host) return '';
	const trimmed = host.trim().toLowerCase().replace(/\.$/, '');
	// IPv6 literals keep their brackets; only a port after them is dropped.
	if (trimmed.startsWith('[')) return trimmed.replace(/(\])(:\d+)?$/, '$1');
	return trimmed.replace(/:\d+$/, '').replace(/\.$/, '');
}

export interface PageRequest {
	/** The request's Host header. */
	host: string | null;
	/** X-Forwarded-Host, if a proxy set it. */
	forwardedHost?: string | null;
	/** Whether the request came through the tunnel (Cloudflare adds a cf-ray header to every request it forwards). */
	viaTunnel: boolean;
}

/**
 * Whether a page request came in on the named tunnel's fixed address. cloudflared may forward the
 * public Host header or rewrite it to the local one (its `httpHostHeader` setting,
 * https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/origin-parameters/),
 * so a request through the tunnel also counts while the open tunnel is the named one.
 */
export function onFixedAddress(request: PageRequest, fixedHostname: string | null, tunnelIsFixed: boolean): boolean {
	const fixed = hostName(fixedHostname);
	if (!fixed) return false;
	if (hostName(request.host) === fixed || hostName(request.forwardedHost) === fixed) return true;
	return request.viaTunnel && tunnelIsFixed;
}

/** Whether the open tunnel's public address is the named tunnel's hostname. */
export function isFixedAddress(publicUrl: string | null, fixedHostname: string | null): boolean {
	if (!publicUrl || !fixedHostname) return false;
	try {
		const url = new URL(publicUrl);
		return url.protocol === 'https:' && hostName(url.host) === hostName(fixedHostname);
	} catch {
		return false;
	}
}

/** What a phone page offers: nothing, Chrome's install box, or the iPhone's Share steps. */
export type InstallOffer = 'none' | 'prompt' | 'steps';

export interface InstallSituation {
	/** The room server said this page is on the fixed address (`/api/version` `install`). */
	installable: boolean;
	/** Already opened from the home screen. */
	standalone: boolean;
	/** The guest pressed "Not now" on this phone. */
	dismissed: boolean;
	/** The guest has joined with a name; the card waits until then. */
	joined: boolean;
	/** The browser handed over its install prompt (Chromium's beforeinstallprompt). */
	canPrompt: boolean;
	/** An iPhone or iPad, where pages cannot open an install box and guests use Share instead. */
	ios: boolean;
}

/**
 * Whether the phone shows the "Keep Songbird on your home screen" card, and what its button does
 * (approved mockups 1 and 2, 2026-12-03). Safari and Firefox have no beforeinstallprompt
 * (https://developer.mozilla.org/en-US/docs/Web/API/BeforeInstallPromptEvent), so iPhones get
 * steps; other browsers without the prompt get no card and keep their own menu.
 */
export function installOffer(situation: InstallSituation): InstallOffer {
	if (!situation.installable || situation.standalone || situation.dismissed || !situation.joined) return 'none';
	if (situation.canPrompt) return 'prompt';
	if (situation.ios) return 'steps';
	return 'none';
}

/** What the service worker does with the network's answer to a page request. */
export type PageAnswer = 'keep' | 'pass' | 'saved';

/**
 * How the service worker treats a page answer (src/service-worker/index.ts):
 * - `pass`: a page the relay made (`RELAY_PAGE_HEADER`): the room-code page, also when the
 *   night's room has closed or the laptop is off. Shown as it is and never saved, so a home
 *   screen icon can always reach the box for tonight's code; the "not on right now" one reloads
 *   by itself until the laptop is back (relay/src/page.ts);
 * - `keep`: the room's own page; shown and saved as the page to fall back on;
 * - `saved`: anything else that is not OK, such as an error page from Cloudflare or a named
 *   tunnel with the laptop off; the saved room page says "Songbird isn't on right now" and keeps
 *   trying.
 */
export function pageAnswer(answer: { status: number; relayPage: boolean }): PageAnswer {
	if (answer.relayPage) return 'pass';
	return answer.status >= 200 && answer.status < 300 ? 'keep' : 'saved';
}
