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
 * so its icon would be dead the next night. That leaves the named tunnel's hostname: until the
 * host has set one up, nothing here offers an install.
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
