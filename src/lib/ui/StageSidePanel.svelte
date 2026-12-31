<script lang="ts">
	// The Soundstage side panel (mockup approved 2026-12-05): Up next and song facts take turns in
	// one card, so facts never sit in the singing space. The turn comes from the clock
	// (src/lib/core/stage/side-panel.ts); two thin bars show which turn it is.
	import { fade } from 'svelte/transition';
	import Lightbulb from '@lucide/svelte/icons/lightbulb';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import { m } from '#lib/paraglide/messages.js';
	import type { Fact } from '#lib/core/ports.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { SidePanel } from '#lib/core/stage/side-panel.ts';
	import type { SongPrep } from '#lib/core/prep/prep.ts';
	import { hiddenTitle } from '#lib/core/party/roulette.ts';
	import { factKindWords, factText, singerNames } from '#lib/client/words.ts';
	import SongArt from './SongArt.svelte';
	import StageUpNext from './StageUpNext.svelte';

	let {
		live,
		now,
		onStage,
		panel,
		facts,
		upNext,
		reduced,
		prep = {}
	}: {
		live: RoomState | null;
		now: number | undefined;
		onStage: boolean;
		panel: SidePanel;
		/** The facts that take turns, already filtered; the panel's fact index wraps round them. */
		facts: readonly Fact[];
		/** Whether the host shows Up next on the Soundstage, which also decides the "Next" line. */
		upNext: boolean;
		reduced: boolean;
		/** How each song is getting ready, for Up next's marks. */
		prep?: Readonly<Record<string, SongPrep>>;
	} = $props();

	const fact = $derived(panel.turn === 'fact' && facts.length ? facts[panel.factIndex % facts.length] : null);
	const dots = $derived(Math.min(facts.length, 8));
	const next = $derived(upNext ? (live?.queue[0] ?? null) : null);
	const nextTitle = $derived(next ? (hiddenTitle(next, false) ? m.roulette_mystery_song() : next.song.title) : '');
</script>

<section class="side" aria-label={panel.turn === 'fact' ? m.factstrip_label() : m.stage_up_next()}>
	{#if panel.alternates}
		<div class="turns" aria-hidden="true">
			<div><div class="fill fact" style:width="{panel.turn === 'fact' ? panel.progress * 100 : 100}%"></div></div>
			<div><div class="fill up" style:width="{panel.turn === 'upNext' ? panel.progress * 100 : 0}%"></div></div>
		</div>
	{/if}
	{#key `${panel.turn}:${fact?.id ?? ''}`}
		<div class="body" in:fade={{ duration: reduced ? 0 : 600 }}>
			{#if fact}
				<div class="kind">
					<Lightbulb size={30} color="var(--gold)" aria-hidden="true" />
					<span>{factKindWords(fact.kind)}</span>
				</div>
				<p class="fact" aria-live="polite">{factText(fact)}</p>
				<div class="source">
					<span>{m.stage_via({ source: fact.sourceName })}</span>
					{#if dots > 1}
						<span class="dots" aria-hidden="true">
							{#each Array.from({ length: dots }, (_, i) => i) as i (i)}
								<span class:on={i === panel.factIndex % dots}></span>
							{/each}
						</span>
					{/if}
				</div>
				{#if next}
					<div class="next">
						<SongArt song={hiddenTitle(next, false) ? { ...next.song, art: undefined } : next.song} size={36} radius={9} />
						<span dir="auto"
							><ParaglideMessage message={m.stage_side_next} inputs={{ singers: singerNames(next), title: nextTitle }}
								>{#snippet strong({ children })}<strong>{@render children?.()}</strong>{/snippet}</ParaglideMessage
							></span
						>
					</div>
				{/if}
			{:else}
				<StageUpNext {live} {now} {onStage} {prep} />
			{/if}
		</div>
	{/key}
</section>

<style>
	.side {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 22px;
		border-radius: 22px;
		background: rgba(29, 18, 48, 0.85);
		border: 1px solid var(--border);
		overflow: hidden;
	}
	.turns {
		display: flex;
		gap: 8px;
	}
	.turns > div {
		flex: 1;
		height: 4px;
		border-radius: 2px;
		background: var(--border-strong);
	}
	.fill {
		height: 4px;
		border-radius: 2px;
	}
	.fill.up {
		background: var(--pink);
	}
	.fill.fact {
		background: var(--gold);
	}
	.body {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.kind {
		display: flex;
		align-items: center;
		gap: 12px;
		text-transform: uppercase;
		font-size: max(16px, var(--read, 0px));
		letter-spacing: 0.16em;
		color: var(--gold);
		font-weight: 700;
	}
	.fact {
		margin: 0;
		font-size: max(25px, var(--read, 0px) * 1.1);
		line-height: 1.35;
	}
	.source {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		font-size: max(17px, var(--read, 0px));
		color: var(--muted);
	}
	.dots {
		display: flex;
		gap: 6px;
	}
	.dots span {
		width: 6px;
		height: 6px;
		border-radius: 3px;
		background: var(--border-strong);
	}
	.dots span.on {
		width: 22px;
		background: var(--gold);
	}
	.next {
		margin-top: auto;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 10px 12px;
		border-radius: 14px;
		background: var(--surface-3);
		font-size: max(17px, var(--read, 0px));
		color: var(--muted);
		min-width: 0;
	}
	.next span {
		min-width: 0;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.next strong {
		color: var(--text);
	}
</style>
