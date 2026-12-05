<script lang="ts">
	// Listens, listeners and the song's place in this device's chart, on a song page (approved
	// "Charts and listen counts" mockup, Trevor 2026-12-04:
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-charts). Counts come from ListenBrainz and
	// count only its users, which the credit line says. Shows nothing when there is nothing real to show.
	import { chartPlace, type Listens } from '#lib/core/songs/charts.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { chartName, chartPick, loadChart, loadListens } from '#lib/client/charts.svelte.ts';
	import Flag from '#lib/ui/Flag.svelte';
	import { language } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import { Globe, Headphones, Users } from '#lib/ui/icons.ts';

	/** Left out while the page loads: only the held space shows. */
	let { song }: { song?: Song } = $props();

	/** undefined while loading. */
	let listens = $state<Listens | null | undefined>(undefined);
	let place = $state<number | null | undefined>(undefined);

	$effect(() => {
		let current = true;
		listens = undefined;
		if (!song) return;
		void loadListens(song).then((found) => {
			if (current) listens = found ?? null;
		});
		return () => {
			current = false;
		};
	});

	$effect(() => {
		const id = chartPick.id;
		let current = true;
		place = undefined;
		if (!song) return;
		void loadChart(id).then((chart) => {
			if (current) place = chartPlace(chart, song);
		});
		return () => {
			current = false;
		};
	});

	/** Full numbers on wide screens; 2.3M and 298K on narrow ones, as in the phone mockup. */
	let width = $state(1024);
	const count = $derived(new Intl.NumberFormat(language(), width <= 640 ? { notation: 'compact', maximumFractionDigits: 1 } : {}));
	const loading = $derived(listens === undefined || place === undefined);
</script>

<svelte:window bind:innerWidth={width} />

{#if loading}
	<!-- Holds the place while the counts load, so the buttons below do not move when they arrive. -->
	<div class="stats loading" aria-hidden="true"><span class="skel box"></span><span class="skel line credit-skel"></span></div>
{:else if listens || place}
	<div class="stats">
		<dl>
			{#if listens}
				<div>
					<Headphones size={20} aria-hidden="true" />
					<dt>{m.song_stats_listens()}</dt>
					<dd>{count.format(listens.listens)}</dd>
				</div>
				<div>
					<Users size={20} aria-hidden="true" />
					<dt>{m.song_stats_listeners()}</dt>
					<dd>{count.format(listens.listeners)}</dd>
				</div>
			{/if}
			{#if place}
				<div>
					{#if chartPick.id === 'world'}<Globe size={20} aria-hidden="true" />{:else}<Flag code={chartPick.id} />{/if}
					<dt>{chartName(chartPick.id)}</dt>
					<dd>{m.song_stats_place({ place })}</dd>
				</div>
			{/if}
		</dl>
		<p class="credit">
			{#if listens}
				<span
					><ParaglideMessage message={m.song_stats_credit} inputs={{}}
						>{#snippet link({ children })}<a href="https://listenbrainz.org/" target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
					></span
				>
			{/if}
			{#if listens && place}<span aria-hidden="true">·</span>{/if}
			{#if place}<span>{m.song_stats_chart_credit()}</span>{/if}
		</p>
	</div>
{/if}

<style>
	.stats {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		align-self: flex-start;
		/* The height of the box and its credit line, held while they load (Trevor, 2026-12-04: no bouncing). */
		min-height: 5.6rem;
	}
	dl {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem 1.25rem;
		margin: 0;
		padding: 0.7rem 1rem;
		border-radius: var(--radius-card);
		background: var(--surface);
		border: 1px solid var(--border);
	}
	dl div {
		display: grid;
		grid-template-columns: auto auto;
		grid-template-areas: 'icon value' 'icon label';
		align-items: center;
		column-gap: 0.6rem;
		line-height: 1.2;
	}
	dl div :global(svg) {
		grid-area: icon;
		color: var(--pink);
	}
	/* A country's flag in the icon's place, at about its size. */
	dl div :global(.flag) {
		grid-area: icon;
		width: 20px;
	}
	dt {
		grid-area: label;
		color: var(--muted);
		font-size: var(--text-small);
	}
	dd {
		grid-area: value;
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.15rem;
		font-weight: 700;
	}
	.credit {
		display: flex;
		flex-wrap: wrap;
		gap: 0.35rem;
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.credit a {
		color: var(--pink);
	}
	.loading {
		justify-content: flex-start;
	}
	.skel.box {
		width: 22rem;
		max-width: 100%;
		height: 3.9rem;
		border-radius: var(--radius-card);
	}
	.credit-skel {
		width: 16rem;
		max-width: 80%;
		height: 0.8rem;
	}
	@media (max-width: 640px) {
		.stats {
			align-self: stretch;
		}
		dl {
			justify-content: space-around;
			gap: 0.5rem;
			padding: 0.6rem 0.5rem;
		}
		dl div {
			grid-template-columns: auto;
			grid-template-areas: 'value' 'label';
			justify-items: center;
			text-align: center;
		}
		dl div :global(svg) {
			display: none;
		}
		dd {
			font-size: 1.1rem;
		}
		.credit {
			justify-content: center;
		}
	}
</style>
