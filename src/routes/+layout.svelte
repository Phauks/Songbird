<script lang="ts">
	import '@fontsource/atkinson-hyperlegible/400.css';
	import '@fontsource/atkinson-hyperlegible/700.css';
	import '@fontsource/space-grotesk/500.css';
	import '@fontsource/space-grotesk/700.css';
	import '@fontsource/lexend/500.css';
	import '@fontsource/lexend/700.css';
	import '../app.css';
	import { install } from '#lib/client/install.svelte.ts';
	import { applyLanguage } from '#lib/client/language.svelte.ts';
	import { reloadOnce } from '#lib/client/room.svelte.ts';

	let { children } = $props();

	// <html lang dir> follow this screen's language (docs/languages.md).
	$effect(() => applyLanguage());
	// Every page is the same installed app (src/lib/client/install.svelte.ts).
	$effect(() => install.serve());
	// A page left open across a deploy asks for built files the new build no longer has, and
	// would show an error page; Vite reports that here, and a reload gets the new build
	// (https://vite.dev/guide/build#load-error-handling).
	$effect(() => {
		const reload = (event: Event) => {
			event.preventDefault();
			reloadOnce();
		};
		window.addEventListener('vite:preloadError', reload);
		return () => window.removeEventListener('vite:preloadError', reload);
	});
</script>

<svelte:head>
	{#if install.installable}
		<link rel="manifest" href="/manifest.webmanifest" />
		<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
		<meta name="apple-mobile-web-app-title" content="Songbird" />
	{/if}
</svelte:head>

{@render children()}

