<script lang="ts">
	// A country's flag beside its name, for the charts (Trevor, 2026-12-05: "charts should include
	// the flags for country ones"). Decorative: the country's name is always shown with it.
	// Nothing for the world chart or a code with no flag (client/flags.ts).
	import { flagOf } from '#lib/client/flags.ts';

	let { code }: { code: string } = $props();

	const src = $derived(flagOf(code));
</script>

{#if src}<img class="flag" {src} alt="" width="20" height="15" loading="lazy" />{/if}

<style>
	.flag {
		flex: none;
		width: 1.25em;
		height: auto;
		aspect-ratio: 4 / 3;
		border-radius: 2px;
		/* A thin edge, so white flags show on light and dark. */
		box-shadow: 0 0 0 1px var(--border);
		vertical-align: -0.15em;
	}
</style>
