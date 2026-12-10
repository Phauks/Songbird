<script lang="ts">
	// A sung song's score beside its row, in the queue's Sung list and in History (approved "Sung
	// songs and History" mockup, Trevor 2026-12-05: https://claude.ai/artifact/7FGzwj6FpYSkRmaGGDy1pD).
	import { Trophy } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { score }: { score: number } = $props();
</script>

<span class="score" title={m.score_badge_label({ score: Math.round(score) })}>
	<Trophy size={16} aria-hidden="true" /><span class="visually-hidden">{m.score_badge_label({ score: Math.round(score) })}</span><span aria-hidden="true">{Math.round(score)}</span>
</span>

<style>
	.score {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		color: var(--gold);
		font-size: var(--text-small);
		font-weight: 700;
	}
	/* In a narrow list (a queue card or History on a small screen) the number alone shows, so the song's name keeps its room. */
	@container (max-width: 26rem) {
		.score :global(svg) {
			display: none;
		}
	}
</style>
