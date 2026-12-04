/**
 * Takes a new build of Songbird into an open page (rules in src/lib/core/updates/reload.ts).
 * SvelteKit asks the server for its build name every minute and whenever the page comes back into
 * view (`version.pollInterval` in vite.config.ts; https://svelte.dev/docs/kit/configuration#version);
 * the service worker is asked to update at the same moments, so the reload gets the new files.
 */
import { updated } from '$app/state';
import { reloadForUpdate } from '#lib/core/updates/reload.ts';

/** Starts following updates; `playing` says whether a song is playing in the room. Returns a stop function. */
export function followNewBuilds(playing: () => boolean): () => void {
	let lastTouch = Date.now();
	const touched = () => (lastTouch = Date.now());
	const check = () => {
		void updated.check().catch(() => false);
		void navigator.serviceWorker
			?.getRegistration()
			.then((registration) => registration?.update())
			.catch(() => undefined);
	};
	const decide = () => {
		const situation = { updated: updated.current, playing: playing(), hidden: document.visibilityState === 'hidden', idleMs: Date.now() - lastTouch };
		if (reloadForUpdate(situation)) location.reload();
	};
	const shown = () => {
		if (document.visibilityState === 'visible') check();
		decide();
	};
	for (const event of ['pointerdown', 'keydown', 'wheel'] as const) window.addEventListener(event, touched, { passive: true });
	document.addEventListener('visibilitychange', shown);
	const timer = setInterval(decide, 5_000);
	return () => {
		for (const event of ['pointerdown', 'keydown', 'wheel'] as const) window.removeEventListener(event, touched);
		document.removeEventListener('visibilitychange', shown);
		clearInterval(timer);
	};
}
