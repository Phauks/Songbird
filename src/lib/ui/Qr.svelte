<script lang="ts">
	// The join QR code with the Songbird mark in the middle and the room code under it
	// (`joinQrSvg` in src/lib/brand/join-qr.ts). `size` is its width; it is taller by the caption.
	import { joinQrSvg } from '#lib/brand/join-qr.ts';

	let { text, code = '', size = 112, label }: { text: string; code?: string; size?: number; label: string } = $props();
	const picture = $derived(joinQrSvg(text, code));
</script>

<div class="qr" role="img" aria-label={label} style:width="{size}px" style:aspect-ratio="{picture.width} / {picture.height}">
	<!-- eslint-disable-next-line svelte/no-at-html-tags -- joinQrSvg draws this SVG here from our own join address and room code -->
	{@html picture.svg}
</div>

<style>
	.qr {
		flex: none;
	}
	.qr :global(svg) {
		width: 100%;
		height: 100%;
		display: block;
	}
</style>
