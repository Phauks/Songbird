<script lang="ts">
	// A screen with a web browser opens this page to show the Soundstage (ShowCode).
	import ShowCode from '#lib/ui/ShowCode.svelte';
	import { m } from '#lib/paraglide/messages.js';
</script>

<svelte:head>
	<title>{m.show_page_title()} · Songbird</title>
</svelte:head>

<ShowCode />
