<script lang="ts">
	// Mixer: everything the host touches during a song (approved Mixer mockup, Trevor 2026-12-06:
	// "move the song controls into Sound, which becomes Mixer" and "on my laptop, i could see all
	// controls"; /mnt/project-files/songbird/screens/queue-mixer/v2/). Where there is room, the player
	// and the faders are on the left and the song presets, Key and tempo and the lyrics on the right,
	// with the faders as tall as the screen allows, so a laptop screen shows every control with no
	// scrolling. On narrow screens it is one column: the player, the faders, the presets, Key and
	// tempo, then the lyrics.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import NowPlayingPanel from '#lib/ui/NowPlayingPanel.svelte';
	import MixPanel from '#lib/ui/MixPanel.svelte';
	import KeyTempoPanel from '#lib/ui/KeyTempoPanel.svelte';
	import SongPresetsPanel from '#lib/ui/SongPresetsPanel.svelte';
	import NowLyrics from '#lib/ui/NowLyrics.svelte';

	let { room, live, hostKey }: { room: RoomConnection | null; live: RoomState | null; hostKey: string } = $props();
</script>

<div class="place">
	<div class="mixer">
		<div class="slot player" data-card="nowPlaying" tabindex="-1"><NowPlayingPanel {room} {live} {hostKey} /></div>
		<div class="slot mix" data-card="mix" tabindex="-1"><MixPanel {room} {live} /></div>
		<div class="side">
			<div class="presets"><SongPresetsPanel {room} {live} /></div>
			<div class="slot keytempo" data-card="keyTempo" tabindex="-1"><KeyTempoPanel {room} {live} /></div>
			<div class="lyrics"><NowLyrics {room} {live} /></div>
		</div>
	</div>
</div>

<style>
	.place {
		container: mixer / inline-size;
	}
	.mixer {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		grid-template-areas: 'player' 'mix' 'side';
		gap: 1.25rem;
	}
	.player {
		grid-area: player;
	}
	.mix {
		grid-area: mix;
	}
	.side {
		grid-area: side;
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
		min-width: 0;
	}
	.slot {
		outline: none;
		scroll-margin-top: 6rem;
		min-width: 0;
	}
	.lyrics:empty,
	.presets:empty {
		display: none;
	}
	/* One column: the lyrics have a box of their own size. */
	.lyrics :global(.lyrics) {
		height: 20rem;
	}
	/* On a phone the eight faders need the card's side padding. */
	@container mixer (max-width: 30rem) {
		.mix :global(.mix) {
			padding-inline: 0.75rem;
			--fader-h: 11rem;
		}
	}
	@container mixer (min-width: 56rem) {
		.mixer {
			grid-template-columns: minmax(0, 1fr) minmax(18rem, 22rem);
			grid-template-areas: 'player side' 'mix side';
			grid-template-rows: auto 1fr;
		}
		/* Key and tempo on top, the lyrics fill the rest of the column's height and scroll inside it. */
		.lyrics {
			flex: 1;
			display: flex;
			flex-direction: column;
			min-height: 0;
			contain: size;
		}
		.lyrics :global(.lyrics) {
			flex: 1;
			height: auto;
		}
		/* The faders take the height left on the screen once the top bar, the player, the names, the
		   levels and the output wave are counted, so all of Mixer fits one screen. */
		.mix :global(.mix) {
			--fader-h: clamp(9rem, 100dvh - 38.75rem, 22rem);
		}
	}
</style>
