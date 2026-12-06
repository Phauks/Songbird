<script lang="ts">
	// The song on stage, in the Soundstage's top bar beside the Songbird logo, so the lyrics and the
	// notes lane get the height it used to take (Trevor, 2026-12-06: "move song info into the top of
	// the stage, to the right of where it says songbird, so we recover more vertical space"). Art,
	// title, artist and each singer with their dot; small chips for paused, a song being prepared,
	// the team, the crown, and a changed key or tempo.
	import type { QueueEntry } from '#lib/core/room/queue.ts';
	import { formatDecimal, formatSigned, listRows } from '#lib/client/language.svelte.ts';
	import { keyTempoChips } from '#lib/core/playback/key-tempo.ts';
	import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';
	import Gauge from '@lucide/svelte/icons/gauge';
	import Crown from '@lucide/svelte/icons/crown';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		entry,
		held,
		paused,
		singers,
		mix,
		team = null,
		crowned = false
	}: {
		entry: QueueEntry;
		held: boolean;
		paused: boolean;
		singers: readonly { name: string; color: string }[];
		/** The room's key and tempo: chips show while either is changed. */
		mix?: { key: number; tempo: number };
		/** Playing Teams: the team singing, shown in its color. */
		team?: { id: string; name: string } | null;
		/** King of the stage: the singer holds the crown. */
		crowned?: boolean;
	} = $props();

	const chips = $derived(mix ? keyTempoChips(mix) : { key: null, tempo: null });
	let width = $state(1600);
</script>

<svelte:window bind:innerWidth={width} />

<section class="song" aria-label={m.stage_now_singing()}>
	<SongArt song={entry.song} size={width < 900 ? 40 : 56} radius={width < 900 ? 9 : 12} glow />
	<div class="text">
		<span class="top">
			<strong class="title" dir="auto">{entry.song.title}</strong>
			{#if held}<span class="chip">{m.stage_getting_ready()}</span>{:else if paused}<span class="chip">{m.stage_paused()}</span>{/if}
			{#if team}<span class="chip team" style:--team="var(--{team.id})" dir="auto">{team.name}</span>{/if}
			{#if crowned}<span class="chip team crown"><Crown size={16} aria-hidden="true" />{m.king_title()}</span>{/if}
			<!-- Key and tempo chips (approved controls mockup, board C): why the song sounds different. -->
			{#if chips.key !== null}<span class="chip on"><ArrowUpDown size={16} aria-hidden="true" />{m.stage_chip_key({ value: formatSigned(chips.key) })}</span>{/if}
			{#if chips.tempo !== null}<span class="chip on"><Gauge size={16} aria-hidden="true" />{m.stage_chip_tempo({ rate: formatDecimal(chips.tempo, 2) })}</span>{/if}
		</span>
		<span class="sub">
			<span class="artist" dir="auto">{entry.song.artist}</span>
			{#if singers.length}
				<span class="sep" aria-hidden="true">·</span>
				<!-- Names joined the way the screen's language joins lists, each with its singer's dot. -->
				{#each listRows(singers.map((s) => s.name)) as row, i (i)}
					{#if row.before}<span class="and">{row.before}</span>{/if}<span class="dot" style:background={singers[i]?.color}></span><span
						class="name"
						dir="auto">{row.name}{row.after}</span
					>
				{/each}
			{/if}
		</span>
	</div>
</section>

<style>
	.song {
		display: flex;
		align-items: center;
		gap: 14px;
		min-width: 0;
		flex: 1 1 auto;
	}
	.text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.top,
	.sub {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		white-space: nowrap;
	}
	.title {
		font-family: var(--font-display);
		font-size: 28px;
		line-height: 1.1;
		letter-spacing: -0.01em;
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
	}
	.sub {
		font-size: 17px;
	}
	.artist {
		color: var(--muted);
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
	}
	.sep,
	.and {
		color: var(--muted);
	}
	.name {
		font-weight: 700;
	}
	.dot {
		flex: none;
		width: 11px;
		height: 11px;
		border-radius: 50%;
		background: var(--blue);
	}
	.chip {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 2px 10px;
		border-radius: var(--radius-pill);
		background: var(--surface-3);
		color: var(--text-soft);
		font-size: 14px;
		font-weight: 700;
	}
	.chip.on {
		background: var(--accent-soft);
		color: var(--pink);
	}
	.team {
		background: transparent;
		border: 2px solid var(--team);
		color: var(--team);
	}
	.crown {
		--team: var(--gold);
	}
	/* A narrow screen: the song takes a row of its own under the logo. */
	@media (max-width: 640px) {
		.song {
			order: 2;
			flex-basis: 100%;
			padding-bottom: 10px;
		}
	}
	@media (max-width: 899px) {
		.song {
			gap: 10px;
		}
		.title {
			font-size: 19px;
		}
		.sub {
			font-size: 13px;
		}
		.chip {
			font-size: 12px;
			padding: 1px 8px;
		}
	}
</style>
