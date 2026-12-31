<script lang="ts">
	// Mixer: everything the host touches during a song (approved Mixer mockup, Trevor 2026-12-06:
	// "move the song controls into Sound, which becomes Mixer" and "on my laptop, i could see all
	// controls"; /mnt/project-files/songbird/screens/queue-mixer/v2/). Where there is room, the player
	// and the faders (with the song presets beside them) are on the left, and the lyrics, the output
	// wave and Key and tempo on the right, with the faders as tall as the screen allows, so a laptop
	// screen shows every control with no scrolling (Trevor, 2026-12-06: "swap lyrics and presets.
	// combine presets into sliders area, recover space so all sliders can be seen without scroll").
	// On narrow screens it is one column: the player, the faders and presets, Key and tempo, the
	// wave, then the lyrics.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import NowPlayingPanel from '#lib/ui/NowPlayingPanel.svelte';
	import MixPanel from '#lib/ui/MixPanel.svelte';
	import KeyTempoPanel from '#lib/ui/KeyTempoPanel.svelte';
	import OutputWave from '#lib/ui/OutputWave.svelte';
	import { PartMeters } from '#lib/client/part-meters.svelte.ts';
	import NowLyrics from '#lib/ui/NowLyrics.svelte';

	let { room, live, hostKey }: { room: RoomConnection | null; live: RoomState | null; hostKey: string } = $props();

	/** Each part's sound now, for the faders' meters and the output wave. */
	const meters = new PartMeters(() => room);
</script>

<div class="place">
	<div class="mixer">
		<div class="slot player" data-card="nowPlaying" tabindex="-1"><NowPlayingPanel {room} {live} {hostKey} /></div>
		<div class="slot mix" data-card="mix" tabindex="-1"><MixPanel {room} {live} {meters} /></div>
		<div class="side">
			<div class="lyrics"><NowLyrics {room} {live} /></div>
			<!-- The sound the speakers play (approved "Output sound" mockup, 2026-12-05), moved beside the faders so they keep their height. -->
			{#if live}
				<div class="card wave"><OutputWave {room} {meters} /></div>
			{/if}
			<div class="slot keytempo" data-card="keyTempo" tabindex="-1"><KeyTempoPanel {room} {live} /></div>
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
		gap: var(--card-gap);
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
		gap: var(--card-gap);
		min-width: 0;
	}
	.slot {
		outline: none;
		scroll-margin-top: 6rem;
		min-width: 0;
	}
	.lyrics:empty {
		display: none;
	}
	/* One column: Key and tempo, the wave, then the lyrics. */
	.keytempo {
		order: 1;
	}
	/* The look switch and room for a row per part (mockup https://claude.ai/artifact/7ixsEjE4E8rJDDY6saLvHG). */
	.wave {
		order: 2;
		display: flex;
		flex-direction: column;
		height: 13.75rem;
		padding: 0.75rem 1rem 0.25rem;
	}
	.lyrics {
		order: 3;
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
			grid-template-columns: minmax(0, 1fr) clamp(19.5rem, 100cqi - 41rem, 22rem);
			grid-template-areas: 'player side' 'mix side';
			grid-template-rows: auto 1fr;
		}
		/* The lyrics on top fill what Key and tempo and the wave leave of the column's height, and
		   scroll inside it. */
		.lyrics {
			order: 0;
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
		/* A short screen takes a little from the wave, for the lyrics above it. */
		.wave {
			height: clamp(10rem, 100dvh - 29rem, 13.75rem);
		}
		/* The faders take the height left on the screen once the top bar, the player, the names and
		   the levels are counted, so all of Mixer fits one screen. */
		.mix :global(.mix) {
			--fader-h: clamp(6.75rem, 100dvh - 28rem, 24rem);
		}
	}
</style>
