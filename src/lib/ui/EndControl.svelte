<script lang="ts">
	// The player's End button, at the end of the song timeline (approved Mixer mockup, Trevor
	// 2026-12-10, https://claude.ai/artifact/HGto3rErAPFHJ9WyyR2xe4: "the controls outside ...
	// should be those not usually in there, like what we did for ending"). It opens two choices:
	// Fade out now and End after this line (trim.ts endEarly). There is no End now: the next
	// button ends the song (Trevor, 2026-12-10). Once an ending is set, it says where the song
	// ends, and its X keeps the song playing (room.ts keepPlaying).
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { ChevronDown, VolumeX, X } from '#lib/ui/icons.ts';
	import Flag from '@lucide/svelte/icons/flag';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		endsAt
	}: {
		room: RoomConnection | null;
		/** Song seconds where an early ending is set, or null. */
		endsAt: number | null;
	} = $props();
</script>

{#if endsAt !== null}
	<span class="ending">
		<Flag size={16} strokeWidth={2.2} aria-hidden="true" />
		<span aria-live="polite">{m.player_ends_at({ time: formatDuration(endsAt) })}</span>
		<button class="keep" aria-label={m.player_keep_playing()} title={m.player_keep_playing()} onclick={() => room?.send({ type: 'keepPlaying' })}>
			<X size={18} strokeWidth={2.4} aria-hidden="true" />
		</button>
	</span>
{:else}
	<Menu label={m.player_end_song()} title={m.player_end_song()} width="250px">
		{#snippet trigger()}
			<Flag size={16} strokeWidth={2.2} aria-hidden="true" />{m.player_end()}<ChevronDown size={16} aria-hidden="true" />
		{/snippet}
		{#snippet children(pick)}
			<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'endEarly', mode: 'now' }))}><VolumeX size={18} aria-hidden="true" />{m.admin_fade_now()}</button>
			<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'endEarly', mode: 'after-line' }))}><Flag size={18} aria-hidden="true" />{m.admin_end_after_line()}</button>
		{/snippet}
	</Menu>
{/if}

<style>
	.ending {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		min-height: var(--tap);
		padding-inline-start: 0.8rem;
		border-radius: var(--radius-pill);
		background: var(--warn-bg);
		color: var(--gold);
		font-weight: 700;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.keep {
		width: var(--tap);
		height: var(--tap);
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
		color: inherit;
		cursor: pointer;
	}
	.keep:hover {
		background: var(--btn-quiet-hover);
	}
	.keep:focus-visible {
		outline: 3px solid var(--pink);
		outline-offset: -3px;
	}
</style>
