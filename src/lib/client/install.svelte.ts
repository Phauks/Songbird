/**
 * Installing Songbird from the Songbird relay's address (Trevor, 2026-12-03 and 2026-12-04).
 * Guest, host and Soundstage pages are one installed app (Trevor, 2026-12-04: "Let's make it all
 * PWA, and it should be the same PWA"): every page links the manifest and runs the service worker
 * (`serve`, from the root layout). Only the guest page holds Chrome's install prompt for its own
 * card (`start`); on the host screen and the Soundstage the browser's own install button shows.
 * The rules are in src/lib/core/joining/install.ts; this file holds what only a browser knows.
 */
import type { VersionInfo } from '#lib/core/updates/version.ts';

/** Chromium's install prompt event (https://developer.mozilla.org/en-US/docs/Web/API/BeforeInstallPromptEvent). Not in TypeScript's DOM types. */
interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISSED_KEY = 'songbird:install-dismissed';

class InstallState {
	/** The room server says this page came through the relay. */
	installable = $state(false);
	/** Chrome's install prompt, held until the guest presses the card's button. */
	prompt = $state<BeforeInstallPromptEvent | null>(null);
	standalone = $state(false);
	installed = $state(false);
	dismissed = $state(false);
	ios = $state(false);
	#started = false;
	#served = false;

	/** Asks the room whether this address may install and, if so, runs the service worker. Safe to call more than once. */
	serve(): void {
		if (this.#served || typeof window === 'undefined') return;
		this.#served = true;
		void this.#ask();
	}

	/** Listens for the browser's install events and asks the room whether this address may install. Safe to call more than once. */
	start(): void {
		if (this.#started || typeof window === 'undefined') return;
		this.#started = true;
		// Holding the event stops Chrome's own banner, so the card decides when to ask (MDN, above).
		window.addEventListener('beforeinstallprompt', (event) => {
			event.preventDefault();
			this.prompt = event as BeforeInstallPromptEvent;
		});
		window.addEventListener('appinstalled', () => {
			this.installed = true;
			this.prompt = null;
		});
		const standalone = window.matchMedia?.('(display-mode: standalone)');
		this.standalone = !!standalone?.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
		standalone?.addEventListener?.('change', (event) => (this.standalone = event.matches));
		// iPadOS reports itself as a Mac, so touch points tell them apart.
		this.ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
		try {
			this.dismissed = localStorage.getItem(DISMISSED_KEY) === '1';
		} catch {
			this.dismissed = false;
		}
		this.serve();
	}

	async #ask(): Promise<void> {
		try {
			const response = await fetch('/api/version', { cache: 'no-store' });
			const info = (await response.json()) as VersionInfo;
			this.installable = info.install === true;
		} catch {
			// Offline or the room is closed: the service worker from an earlier visit keeps working.
			return;
		}
		if (this.installable && window.isSecureContext && 'serviceWorker' in navigator) {
			try {
				await navigator.serviceWorker.register('/service-worker.js', { type: import.meta.env.DEV ? 'module' : 'classic' });
			} catch {
				// Only the offline screen and a faster start depend on it.
			}
		}
	}

	/** Opens Chrome's install box. */
	async install(): Promise<void> {
		const prompt = this.prompt;
		if (!prompt) return;
		this.prompt = null;
		await prompt.prompt();
		const { outcome } = await prompt.userChoice;
		if (outcome === 'accepted') this.installed = true;
	}

	/** "Not now": the card stays away on this phone. */
	dismiss(): void {
		this.dismissed = true;
		try {
			localStorage.setItem(DISMISSED_KEY, '1');
		} catch {
			// Hidden for this visit only.
		}
	}
}

export const install = new InstallState();
