<script lang="ts">
	// Charts by country (approved "Charts and listen counts" mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-charts), a section of Discover on the
	// host screen and guest devices (approved Discover mockup, 2026-12-05). The top 8 show; Show all
	// opens the whole chart on its own page (Trevor, 2026-12-05: "either allow incremental
	// expansion, or open elsewhere"). Each device picks its own chart (charts.svelte.ts). Country
	// charts show their flag (Trevor, 2026-12-05: "charts should include the flags for country ones").
	import type { Chart } from '#lib/core/songs/charts.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { chartChoices, chartPick, loadChart } from '#lib/client/charts.svelte.ts';
	import { browsing } from '#lib/client/browse.svelte.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SongRow from '#lib/ui/SongRow.svelte';
	import Flag from '#lib/ui/Flag.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';

	let { actions, card = false, onopen }: { actions: SongActions; card?: boolean; onopen?: () => void } = $props();

	/** Songs before Show all (mockup: two columns of four on the host screen). */
	const SHOWN = 8;
	const titleId = $props.id();

	/** undefined while loading, null when it failed. */
	let chart = $state<Chart | null | undefined>(undefined);
	let retry = $state(0);
	const choices = $derived(chartChoices());

	$effect(() => {
		const id = chartPick.id;
		void retry;
		let current = true;
		chart = undefined;
		void loadChart(id).then((found) => {
			if (current) chart = found;
		});
		return () => {
			current = false;
		};
	});

	const songs = $derived(chart ? chart.songs.slice(0, SHOWN) : []);
</script>

<section class="charts" class:card aria-labelledby={titleId}>
	<div class="head">
		{#if card}<CardTitle id={titleId}>{m.chart_title()}</CardTitle>{:else}<h2 id={titleId}>{m.chart_title()}</h2>{/if}
		<select aria-label={m.chart_pick()} value={chartPick.id} onchange={(event) => chartPick.pick(event.currentTarget.value)}>
			<!-- Where the browser draws its own list (appearance: base-select), the closed box shows the flag too. -->
			<button><selectedcontent></selectedcontent></button>
			{#each choices as choice (choice.id)}
				<option value={choice.id}><Flag code={choice.id} />{choice.name}</option>
			{/each}
		</select>
	</div>

	{#if chart === undefined}
		<!-- Holds the place of the rows while the chart loads. -->
		<ol class="rows" aria-hidden="true">
			{#each { length: SHOWN } as _, index (index)}<li><SongRow number={index + 1} /></li>{/each}
		</ol>
	{:else if chart === null}
		<div class="failed" role="status">
			<span>{m.chart_failed()}</span>
			<button class="btn" onclick={() => retry++}>{m.common_try_again()}</button>
		</div>
	{:else}
		<ol class="rows">
			{#each songs as song, index (song.id)}
				<li><SongRow {song} {actions} number={index + 1} {onopen} /></li>
			{/each}
		</ol>
		<div class="foot">
			<span class="credit"
				><ParaglideMessage message={m.chart_credit} inputs={{}}
					>{#snippet link({ children })}<a href="https://www.deezer.com/" target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
				></span
			>
			{#if chart.songs.length > SHOWN}
				<button class="btn" onclick={() => chart && browsing.open({ kind: 'chart', id: chart.id })}>
					{m.browse_show_all_count({ count: chart.songs.length })}
				</button>
			{/if}
		</div>
	{/if}
</section>

<style>
	.charts {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		container-type: inline-size;
	}
	.head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-title);
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.4rem;
	}
	/* Wide enough for two songs side by side (host screen): 1 and 2 on the first row, as in the mockup. */
	@container (min-width: 52rem) {
		.rows {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			column-gap: 0.9rem;
		}
	}
	.foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.credit {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.credit a {
		color: var(--pink);
	}
	.failed {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.75rem;
		color: var(--muted);
	}
</style>
