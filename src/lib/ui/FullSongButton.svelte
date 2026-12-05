<script lang="ts">
	// Full song on a song page (approved mockup https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-full-song):
	// turns the art into YouTube's player and back. It shows only once the room found a video the
	// song page can play, and it sits last in the row so its arrival moves nothing else. On narrow
	// screens it is an icon only, like the heart beside it.
	import { fullSongs } from '#lib/client/full-song.svelte.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { MonitorPlay } from '#lib/ui/icons.ts';

	let { song }: { song: Song } = $props();

	const open = $derived(fullSongs.open === song.id);

	$effect(() => {
		void fullSongs.look(song);
	});
</script>

{#if fullSongs.video(song)}
	<button class="btn fullsong" class:selected={open} aria-pressed={open} title={m.full_song_button()} onclick={() => fullSongs.toggle(song)}>
		<MonitorPlay size={20} aria-hidden="true" /><span class="label">{m.full_song_button()}</span>
	</button>
{/if}

<style>
	.fullsong {
		font-weight: 700;
	}
	/* On a narrow screen the row has no room for its words beside Add to queue, so it is an icon
	   the size of the heart; the words stay for screen readers. */
	@media (max-width: 640px) {
		.fullsong {
			min-width: var(--tap);
			padding: 0;
		}
		.label {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}
</style>
