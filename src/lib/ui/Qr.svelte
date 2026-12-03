<script lang="ts">
	import { renderSVG } from 'uqr';

	let { text, size = 112, label }: { text: string; size?: number; label: string } = $props();
	const svg = $derived(renderSVG(text, { border: 1, whiteColor: '#f6f0ff', blackColor: '#1d1230' }));
</script>

<div class="qr" role="img" aria-label={label} style:width="{size}px" style:height="{size}px">
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- uqr draws this SVG here from our own join address -->
	{@html svg}
</div>

<style>
	.qr {
		flex: none;
		border-radius: 8px;
		overflow: hidden;
	}
	.qr :global(svg) {
		width: 100%;
		height: 100%;
		display: block;
	}
</style>
