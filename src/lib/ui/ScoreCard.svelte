<script lang="ts">
	// The score after a song (approved Results board, 2026-12-03).
	import { bestTonight, earlierBest, type SongScore } from '#lib/core/singing/live-score.ts';
	import { timingWords } from '#lib/client/words.ts';
	import { formatDecimal, formatPercent } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import Star from '@lucide/svelte/icons/star';

	let { score, scores, nextUp, crowd = null }: { score: SongScore; scores: SongScore[]; nextUp: string | null; crowd?: string | null } = $props();

	const top = $derived(score.singers[0]);
	const others = $derived(score.singers.slice(1));
	const best = $derived(bestTonight(scores));
	const before = $derived(earlierBest(scores, score, top.singer, score.title));
	const whole = $derived(Math.floor(top.total));
	const decimals = $derived(String(Math.round((top.total - whole) * 1000)).padStart(3, '0'));
	const pct = formatPercent;
	const parts = $derived([
		{ name: m.score_pitch(), value: pct(top.pitch), bar: top.pitch, color: 'var(--blue)', note: m.score_pitch_note({ inTune: top.notesInTune, total: top.noteCount }) },
		{ name: m.score_timing(), value: pct(top.timing), bar: top.timing, color: 'var(--violet)', note: timingWords(top.onset) },
		{ name: m.score_steady(), value: pct(top.steadiness), bar: top.steadiness, color: 'var(--teal)', note: m.score_steady_note() },
		{
			name: m.score_bonus(),
			value: `+${formatDecimal(top.bonus, 1)}`,
			bar: Math.min(1, top.bonus / 3),
			color: 'var(--gold)',
			note: m.score_bonus_note({ seconds: top.vibratoSeconds, held: top.longNotesHeld, total: top.longNotes })
		}
	]);
</script>

<div class="card">
	<header>
		<div>
			<span class="label">{m.scorecard_title()}</span>
			<h1 dir="auto">{m.scorecard_heading({ singer: top.singer, title: score.title })}</h1>
			{#if crowd}<p class="crowd"><Star size={22} aria-hidden="true" />{crowd}</p>{/if}
		</div>
		{#if nextUp}<span class="next" dir="auto">{nextUp}</span>{/if}
	</header>

	<div class="grid">
		<section class="total" aria-label={m.scorecard_total()}>
			<span class="big">{whole}<small>.{decimals}</small></span>
			{#if top.total >= best && scores.length > 1}<span class="badge">{m.scorecard_best_tonight()}</span>{/if}
			{#if before !== null}<span class="muted" dir="auto">{m.scorecard_personal_best({ singer: top.singer, score: formatDecimal(before, 3) })}</span>{/if}
			{#each others as other (other.singer)}<span class="muted" dir="auto">{m.scorecard_other_singer({ singer: other.singer, score: formatDecimal(other.total, 3) })}</span>{/each}
		</section>

		<div class="right">
			<section class="parts" aria-label={m.scorecard_parts()}>
				{#each parts as p (p.name)}
					<div class="part">
						<div class="head"><strong>{p.name}</strong><span>{p.value}</span></div>
						<div class="track"><div style:width="{p.bar * 100}%" style:background={p.color}></div></div>
						<span class="muted">{p.note}</span>
					</div>
				{/each}
			</section>

			<section class="lines" aria-label={m.scorecard_lines_label()}>
				<div class="head"><strong>{m.scorecard_lines_title()}</strong><span class="muted">{m.scorecard_lines_note()}</span></div>
				<div class="bars">
					{#each top.lines as share, i (i)}
						<div style:height="{Math.max(4, share * 100)}%" style:background={share >= 0.9 ? 'var(--gold)' : share >= 0.75 ? 'var(--blue)' : 'var(--score-line-low)'}></div>
					{/each}
				</div>
				<div class="ends muted"><span>{m.scorecard_start()}</span><span>{m.scorecard_end()}</span></div>
			</section>
		</div>
	</div>
</div>

<style>
	.crowd {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 6px 0 0;
		font-size: 20px;
		color: var(--gold);
	}
	.card {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 24px;
		min-height: 0;
	}
	header {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 20px;
	}
	header div {
		display: flex;
		flex-direction: column;
		gap: 4px;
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
		font-size: 44px;
	}
	.next {
		font-size: 20px;
		color: var(--muted);
		white-space: nowrap;
	}
	.grid {
		flex: 1;
		display: grid;
		grid-template-columns: 400px minmax(0, 1fr);
		gap: 32px;
		min-height: 0;
	}
	.total {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 14px;
		border-radius: 28px;
		background: rgba(29, 18, 48, 0.85);
		border: 1px solid var(--border);
	}
	.big {
		font-family: var(--font-display);
		font-size: 150px;
		font-weight: 700;
		line-height: 0.9;
		letter-spacing: -0.04em;
	}
	.big small {
		font-size: 64px;
		color: var(--muted);
	}
	.badge {
		padding: 8px 20px;
		border-radius: var(--radius-pill);
		background: var(--warn-bg);
		color: var(--gold);
		font-size: 22px;
		font-weight: 700;
	}
	.muted {
		font-size: 18px;
		color: var(--muted);
	}
	.right {
		display: flex;
		flex-direction: column;
		gap: 20px;
		min-width: 0;
		min-height: 0;
	}
	.parts {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 14px;
	}
	.part,
	.lines {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 16px 20px;
		border-radius: 18px;
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.head {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 12px;
	}
	.head strong {
		font-size: 21px;
	}
	.head span {
		font-family: var(--font-display);
		font-size: 28px;
		font-weight: 700;
	}
	.head span.muted {
		font-family: inherit;
		font-size: 16px;
		font-weight: 400;
	}
	.track {
		height: 10px;
		border-radius: 5px;
		background: var(--surface-3);
	}
	.track div {
		height: 10px;
		border-radius: 5px;
	}
	.part .muted {
		font-size: 16px;
	}
	.lines {
		flex: 1;
		min-height: 0;
	}
	.bars {
		flex: 1;
		display: flex;
		align-items: flex-end;
		gap: 6px;
		min-height: 60px;
	}
	.bars div {
		flex: 1;
		border-radius: 6px 6px 2px 2px;
	}
	.ends {
		display: flex;
		justify-content: space-between;
		font-size: 15px;
	}
</style>
