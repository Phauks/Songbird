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
	import PadRoot from '#lib/ui/PadRoot.svelte';

	let { children } = $props();

	// <html lang dir> follow this screen's language (docs/languages.md).
	$effect(() => applyLanguage());
	// Every page is the same installed app (src/lib/client/install.svelte.ts).
	$effect(() => install.serve());
</script>

<svelte:head>
	{#if install.installable}
		<link rel="manifest" href="/manifest.webmanifest" />
		<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
		<meta name="apple-mobile-web-app-title" content="Songbird" />
	{/if}
</svelte:head>

{@render children()}

<PadRoot />
