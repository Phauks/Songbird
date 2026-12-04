<script lang="ts">
	// The song on stage at the top of the TV (approved Stage mockup, 2026-12-03): art, title,
	// artist and each singer with their dot, and live scores while scoring is on.
	import type { QueueEntry } from '#lib/core/room/queue.ts';
	import { formatDecimal, formatSigned, listRows } from '#lib/client/language.svelte.ts';
	import { keyTempoChips } from '#lib/core/playback/key-tempo.ts';
	import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';
	import Gauge from '@lucide/svelte/icons/gauge';
	import Crown from '@lucide/svelte/icons/crown';
	import LiveScore from '#lib/ui/LiveScore.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { ComponentProps } from 'svelte';

	let {
		entry,
		compact,
		held,
		paused,
		singers,
		scores,
		mix,
		team = null,
		crowned = false
	}: {
		entry: QueueEntry;
		/** Smaller while the notes lane is showing. */
		compact: boolean;
		held: boolean;
		paused: boolean;
		singers: ComponentProps<typeof LiveScore>['singers'];
		scores: boolean;
		/** The room's key and tempo: chips show while either is changed. */
		mix?: { key: number; tempo: number };
		/** Playing Teams: the team singing, shown in its color by the label. */
		team?: { id: string; name: string } | null;
		/** King of the stage: the singer holds the crown. */
		crowned?: boolean;
	} = $props();

	const chips = $derived(mix ? keyTempoChips(mix) : { key: null, tempo: null });
</script>

<section class="now" class:compact>
	<SongArt song={entry.song} size={compact ? 92 : 168} radius={compact ? 16 : 22} glow />
	<div>
		<span class="label"
			>{held ? m.stage_getting_ready() : paused ? m.stage_paused() : m.stage_now_singing()}{#if team}<span class="team" style:--team="var(--{team.id})" dir="auto"
					>{team.name}</span
				>{/if}{#if crowned}<span class="team crown"><Crown size={18} aria-hidden="true" />{m.king_title()}</span>{/if}</span
		>
		<h1 dir="auto">{entry.song.title}</h1>
		{#if !compact}<span class="artist" dir="auto">{entry.song.artist}</span>{/if}
		<span class="singer">
			<!-- Names joined the way the screen's language joins lists, each with its singer's dot. -->
			{#each listRows(singers.map((s) => s.name)) as row, i (i)}
				{#if row.before}<span class="and">{row.before}</span>{/if}<span class="dot" style:background={singers[i]?.color}></span><span
					dir="auto">{row.name}{row.after}</span
				>
			{/each}
		</span>
		{#if chips.key !== null || chips.tempo !== null}
			<!-- Key and tempo chips (approved controls mockup, board C): why the song sounds different. -->
			<span class="chips">
				{#if chips.key !== null}<span class="chip-on"><ArrowUpDown size={20} aria-hidden="true" />{m.stage_chip_key({ value: formatSigned(chips.key) })}</span>{/if}
				{#if chips.tempo !== null}<span class="chip-on"><Gauge size={20} aria-hidden="true" />{m.stage_chip_tempo({ rate: formatDecimal(chips.tempo, 2) })}</span>{/if}
			</span>
		{/if}
	</div>
	{#if scores}<div class="scores"><LiveScore {singers} /></div>{/if}
</section>

<style>
	.team {
		margin-inline-start: 0.75rem;
		padding: 0.1rem 0.75rem;
		border-radius: 999px;
		border: 2px solid var(--team);
		color: var(--team);
	}
	.crown {
		--team: var(--gold);
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
	}
	.now {
		display: flex;
		align-items: center;
		gap: 28px;
	}
	.now > div {
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}
	.label {
		text-transform: uppercase;
		font-size: 18px;
		letter-spacing: 0.16em;
		color: var(--pink);
		font-weight: 700;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 56px;
		line-height: 1.05;
		letter-spacing: -0.02em;
	}
	.artist {
		font-size: 24px;
		color: var(--muted);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip-on {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 12px;
		border-radius: var(--radius-pill);
		background: var(--accent-soft);
		color: var(--pink);
		font-size: 20px;
		font-weight: 700;
	}
	.singer {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		margin-top: 6px;
		font-size: 22px;
		font-weight: 700;
	}
	.dot {
		width: 14px;
		height: 14px;
		border-radius: 50%;
		background: var(--blue);
	}
	.now.compact {
		gap: 22px;
	}
	.now.compact h1 {
		font-size: 40px;
	}
	.now .scores {
		margin-left: auto;
		display: flex;
		gap: 12px;
	}
	.and {
		margin: 0 4px;
		color: var(--muted);
		font-weight: 400;
	}
</style>
