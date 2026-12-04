<script lang="ts">
	import '@fontsource/atkinson-hyperlegible/400.css';
	import '@fontsource/atkinson-hyperlegible/700.css';
	import '@fontsource/space-grotesk/500.css';
	import '@fontsource/space-grotesk/700.css';
	import '@fontsource/lexend/500.css';
	import '@fontsource/lexend/700.css';
	import '../app.css';
	import { applyLanguage } from '#lib/client/language.svelte.ts';
	import PadRoot from '#lib/ui/PadRoot.svelte';

	let { children } = $props();

	// <html lang dir> follow this screen's language (docs/languages.md).
	$effect(() => applyLanguage());
</script>

{@render children()}

<PadRoot />
