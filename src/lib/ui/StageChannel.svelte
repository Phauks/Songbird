<script lang="ts">
	// The facts channel on an idle TV (approved song facts mockup, 2026-12-03): one saved song and
	// one fact about it at a time.
	import type { LibraryFact } from '#lib/client/facts.svelte.ts';
	import { factText } from '#lib/client/words.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { item, position, total }: { item: LibraryFact; position: number; total: number } = $props();
</script>

<section class="channel" aria-label={m.stage_facts_channel()}>
	<span class="badge">{m.stage_facts_channel()}</span>
	<div class="channel-body">
		<SongArt song={item.song} size={300} radius={28} glow />
		<div>
			<strong dir="auto">{item.song.title}</strong>
			<span class="artist" dir="auto">{item.song.artist}</span>
			{#key item.fact.id}<p>{factText(item.fact)}</p>{/key}
			<span class="via">{m.stage_channel_via({ source: item.fact.sourceName })}</span>
		</div>
	</div>
	<span class="visually-hidden">{m.stage_fact_position({ index: position, total })}</span>
</section>

<style>
	.channel {
		flex: 1;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 28px;
	}
	.badge {
		text-transform: uppercase;
		align-self: flex-start;
		padding: 6px 14px;
		border-radius: 8px;
		background: var(--accent);
		color: var(--accent-ink);
		font-weight: 700;
		font-size: 18px;
		letter-spacing: 0.12em;
	}
	.channel-body {
		display: flex;
		align-items: center;
		gap: 48px;
	}
	.channel-body > div {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.channel strong {
		font-family: var(--font-display);
		font-size: 40px;
	}
	.channel p {
		margin: 10px 0 0;
		font-family: var(--font-display);
		font-size: 40px;
		font-weight: 500;
		line-height: 1.2;
		animation: fade 0.8s ease-out;
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
	.artist {
		font-size: 24px;
		color: var(--muted);
	}
	.via {
		font-size: 17px;
		color: var(--muted);
	}
</style>
