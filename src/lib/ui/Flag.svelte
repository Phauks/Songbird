<script lang="ts">
	// A country's flag beside its name, for the charts (Trevor, 2026-12-05: "charts should include
	// the flags for country ones"). Decorative: the country's name is always shown with it.
	// The world chart shows a globe instead (Trevor, 2026-12-05: "worldwide should use a globe");
	// a code with no flag shows nothing (client/flags.ts).
	import { flagOf } from '#lib/client/flags.ts';
	import { Globe } from '#lib/ui/icons.ts';

	let { code }: { code: string } = $props();

	const src = $derived(flagOf(code));
</script>

{#if code === 'world'}<span class="flag globe"><Globe size="1.1em" aria-hidden="true" /></span>{:else if src}<img
		class="flag"
		{src}
		alt=""
		width="20"
		height="15"
		loading="lazy"
	/>{/if}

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
	/* The globe takes a flag's width, so names line up, without the flag's edge. */
	.globe {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		aspect-ratio: auto;
		box-shadow: none;
		color: var(--pink);
	}
</style>
