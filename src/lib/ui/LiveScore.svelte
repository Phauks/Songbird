<script lang="ts">
	// "Score so far" on the stage while someone sings (approved Main board, 2026-12-03).
	import type { SingerLive } from '#lib/client/room.svelte.ts';
	import { timingWords } from '#lib/core/live-score.ts';
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { singers }: { singers: { name: string; color: string; live?: SingerLive }[] } = $props();
	const scored = $derived(singers.filter((s) => s.live).slice(0, 2));
</script>

{#each scored as s (s.name)}
	{@const score = s.live!.score}
	<section class="live" aria-label={m.livescore_label({ name: s.name })}>
		<div class="total">
			<span class="label"><span class="dot" style:background={s.color}></span><span dir="auto">{scored.length > 1 ? s.name : m.livescore_so_far()}</span></span>
			<span class="big">{Math.floor(score.total)}<small>.{String(Math.floor((score.total % 1) * 10))}</small></span>
		</div>
		<div class="parts">
			<span><span>{m.score_pitch()}</span><strong>{formatPercent(score.pitch)}</strong></span>
			<span><span>{m.score_timing()}</span><strong>{timingWords(score.onset)}</strong></span>
			<span><span>{m.score_streak()}</span><strong class="gold">{m.score_streak_notes({ count: score.streak })}</strong></span>
		</div>
	</section>
{/each}

<style>
	.live {
		display: flex;
		align-items: center;
		gap: 18px;
		padding: 14px 22px;
		border-radius: 20px;
		background: rgba(29, 18, 48, 0.85);
		border: 1px solid var(--border);
	}
	.total {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
	}
	.label {
		text-transform: uppercase;
		display: inline-flex;
		align-items: center;
		gap: 8px;
		font-size: 15px;
		letter-spacing: 0.14em;
		color: var(--muted);
		font-weight: 700;
	}
	.dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
	}
	.big {
		font-family: var(--font-display);
		font-size: 54px;
		font-weight: 700;
		line-height: 1;
	}
	.big small {
		font-size: 26px;
		color: var(--muted);
	}
	.parts {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 17px;
		min-width: 210px;
	}
	.parts > span {
		display: flex;
		justify-content: space-between;
		gap: 12px;
	}
	.parts > span > span {
		color: var(--muted);
	}
	.gold {
		color: var(--gold, #ffd166);
	}
</style>
