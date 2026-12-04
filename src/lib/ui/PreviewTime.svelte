<script lang="ts">
	// "Preview · 0:12 of 0:30" under a song's artist while its preview plays (approved previews mockup).
	import { preview } from '#lib/client/preview.svelte.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { id }: { id: string } = $props();
</script>

{#if preview.playing === id}
	<span class="time">{m.preview_time({ time: formatDuration(preview.time), length: formatDuration(preview.length) })}</span>
{/if}

<style>
	.time {
		color: var(--pink);
		font-size: var(--text-small);
		font-variant-numeric: tabular-nums;
	}
</style>
