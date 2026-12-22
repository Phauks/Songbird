<script lang="ts">
	// A battle on the TV while it is sung (approved party modes mockup, board "Stage · Battle",
	// 2026-12-04): each singer with their colour, live score, share in tune and streak, a tug bar
	// between two singers showing who leads, and what keeps it fair. Take turns shows the scores of
	// turns already sung next to the live one.
	import type { QueueEntry } from '#lib/core/room/queue.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import type { PartySettings } from '#lib/core/party/settings.ts';
	import { battleSongs } from '#lib/core/party/battle.ts';
	import type { SongTally } from '#lib/core/party/tally.ts';
	import type { SingerLive } from '#lib/client/room.svelte.ts';
	import { formatDecimal, formatPercent } from '#lib/client/language.svelte.ts';
	import { battleStep } from '#lib/client/party-words.ts';
	import Swords from '@lucide/svelte/icons/swords';
	import Flame from '@lucide/svelte/icons/flame';
	import { m } from '#lib/paraglide/messages.js';
	import Fill from '#lib/ui/kit/Fill.svelte';

	let {
		entry,
		singers,
		party,
		tally,
		scored
	}: {
		entry: QueueEntry;
		/** Who sings now, with colour and live score (the stage's singers). */
		singers: { name: string; color: string; live?: SingerLive }[];
		party: PartySettings;
		tally: SongTally[];
		/** Scoring is on, so scores show. */
		scored: boolean;
	} = $props();

	const battle = $derived(entry.battle!);
	const step = $derived(battleStep(battle));
	/** Everyone in the battle: live while singing, else their turn's score this round. */
	const columns = $derived.by(() => {
		const done = battleSongs(tally, battle.id).filter((song) => song.battle?.round === battle.round);
		return battle.singers.map((name, slot) => {
			const now = singers.find((s) => sameSinger(s.name, name));
			const sung = done.find((song) => song.battle?.turn === slot)?.singers.find((s) => sameSinger(s.name, name));
			return {
				name,
				color: now?.color ?? 'var(--faint)',
				singing: !!now,
				total: now?.live?.score.total ?? sung?.score ?? null,
				pitch: now?.live?.score.pitch ?? sung?.pitch ?? null,
				streak: now?.live?.score.streak ?? null
			};
		});
	});
	const tug = $derived.by(() => {
		if (columns.length !== 2) return null;
		const [a, b] = columns.map((c) => c.total ?? 0);
		return a + b > 0 ? a / (a + b) : 0.5;
	});
	const fair = $derived(
		[party.sameSpeed ? m.battle_fair_speed() : '', party.noGuide ? m.battle_fair_guide() : ''].filter(Boolean).join(', ')
	);
</script>

<section class="battle" aria-label={m.battle_eyebrow()}>
	<p class="eyebrow">
		<Swords size={28} aria-hidden="true" />
		<span dir="auto">{m.battle_phone_title({ title: m.stage_title_artist({ title: entry.song.title, artist: entry.song.artist }) })}</span>
		{#if step}<span class="step">{step}</span>{/if}
	</p>
	<div class="columns" class:many={columns.length > 2}>
		{#each columns as column (column.name)}
			<div class="column" class:resting={!column.singing}>
				<span class="name"><span class="dot" style:background={column.color}></span><span dir="auto">{column.name}</span></span>
				{#if scored}
					<span class="big">{column.total === null ? '…' : formatDecimal(column.total, 1)}</span>
					{#if column.pitch !== null}<span class="detail">{m.battle_in_tune({ percent: formatPercent(column.pitch) })}</span>{/if}
					{#if column.streak}<span class="streak"><Flame size={20} aria-hidden="true" />{m.score_streak_notes({ count: column.streak })}</span>{/if}
				{/if}
			</div>
		{/each}
	</div>
	{#if scored && tug !== null}
		<div class="tug" role="presentation">
			<span><Fill share={tug} seconds={0.4} easing="ease" color={columns[0].color} /></span>
			<span><Fill share={1 - tug} seconds={0.4} easing="ease" color={columns[1].color} from="right" /></span>
		</div>
	{/if}
	{#if fair}<p class="fair">{fair}</p>{/if}
</section>

<style>
	.battle {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.eyebrow {
		display: flex;
		align-items: center;
		gap: 12px;
		margin: 0;
		font-size: 22px;
		font-weight: 700;
		color: var(--pink);
	}
	.step {
		margin-left: auto;
		color: var(--muted);
	}
	.columns {
		display: flex;
		justify-content: space-between;
		gap: 24px;
	}
	.column {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 14px 22px;
		border-radius: 20px;
		background: color-mix(in srgb, var(--surface) 85%, transparent);
		border: 1px solid var(--border);
	}
	.column:nth-child(even) {
		align-items: flex-end;
		text-align: end;
	}
	.many .column:nth-child(even) {
		align-items: flex-start;
		text-align: start;
	}
	.column.resting {
		opacity: 0.6;
	}
	.name {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		font-size: 26px;
		font-weight: 700;
	}
	.dot {
		width: 14px;
		height: 14px;
		border-radius: 50%;
	}
	.big {
		font-family: var(--font-display);
		font-size: 60px;
		font-weight: 700;
		line-height: 1;
		font-variant-numeric: tabular-nums;
	}
	.detail {
		font-size: 20px;
		color: var(--muted);
	}
	.streak {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 20px;
		color: var(--gold);
	}
	.tug {
		display: flex;
		height: 12px;
		border-radius: var(--radius-pill);
		overflow: hidden;
		background: var(--surface);
	}
	/* Each side fills the whole bar from its own end, so the two always meet. */
	.tug {
		position: relative;
	}
	.tug span {
		position: absolute;
		inset: 0;
	}
	.fair {
		margin: 0;
		text-align: center;
		font-size: 18px;
		color: var(--muted);
	}
</style>
