/**
 * When guests may keep Songbird on their phone's home screen (Trevor, 2026-12-03: "allow
 * non-host to be PWA"; 2026-12-04: "make guest page a PWA").
 *
 * A home screen icon belongs to one address (origin), and so does what the phone remembers, such
 * as the guest's name. Installing also needs https (a secure context)
 * (https://web.dev/articles/install-criteria,
 * https://developer.mozilla.org/en-US/docs/Web/Security/Secure_contexts). Every guest joins
 * through the Songbird relay (Trevor, 2026-12-04: "let's just have it all go through the durable
 * object"), whose one https address is the same every night, so a page opened there may install.
 */

/** Lowercase host name without a port or a trailing dot. */
export function hostName(host: string | null | undefined): string {
	if (!host) return '';
	const trimmed = host.trim().toLowerCase().replace(/\.$/, '');
	// IPv6 literals keep their brackets; only a port after them is dropped.
	if (trimmed.startsWith('[')) return trimmed.replace(/(\])(:\d+)?$/, '$1');
	return trimmed.replace(/:\d+$/, '').replace(/\.$/, '');
}

/**
 * Whether a page request came in through the relay: the relay sets X-Forwarded-Host on every
 * request it passes to the laptop (relay/src/room.ts).
 */
export function onRelay(forwardedHost: string | null | undefined, relayUrl: string): boolean {
	const relay = hostName(hostOf(relayUrl));
	return relay !== '' && hostName(forwardedHost) === relay;
}

/** Whether the relay's address is one a phone can install from: https. */
export function relayInstallable(relayUrl: string): boolean {
	try {
		return new URL(relayUrl).protocol === 'https:';
	} catch {
		return false;
	}
}

function hostOf(url: string): string {
	try {
		return new URL(url).host;
	} catch {
		return '';
	}
}

/** What a phone page offers: nothing, Chrome's install box, or the iPhone's Share steps. */
export type InstallOffer = 'none' | 'prompt' | 'steps';

export interface InstallSituation {
	/** The room server said this page may install (`/api/version` `install`). */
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
 * - `saved`: anything else that is not OK, such as an error page from Cloudflare; the saved room
 *   page says "Songbird isn't on right now" and keeps trying.
 */
export function pageAnswer(answer: { status: number; relayPage: boolean; redirect?: boolean }): PageAnswer {
	// The relay sends the app's start page on to the host screen with a redirect; follow it.
	if (answer.relayPage || answer.redirect) return 'pass';
	return answer.status >= 200 && answer.status < 300 ? 'keep' : 'saved';
}
