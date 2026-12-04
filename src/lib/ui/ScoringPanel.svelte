<script lang="ts">
	// Admin's Scoring card (approved pitch and scoring mockups, 2026-12-03): finding the tune,
	// scoring, phone mics, strictness, octave-free, and which parts of the score count.
	import type { RoomState } from '#lib/core/queue.ts';
	import type { Strictness } from '#lib/core/scoring.ts';
	import { scoringOn, type ScoringSettings } from '#lib/core/live-score.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const STRICTNESS_CHOICES: [Strictness, () => string, () => string][] = [
		['party', m.admin_strict_party, m.admin_strict_party_hint],
		['normal', m.admin_strict_normal, m.admin_strict_normal_hint],
		['strict', m.admin_strict_strict, m.admin_strict_strict_hint]
	];
	/** The parts of the score beside pitch, each of which the host can leave out. */
	const SCORE_PARTS: ['timing' | 'steadiness' | 'bonus', () => string, () => string][] = [
		['timing', m.admin_part_timing, m.admin_part_timing_hint],
		['steadiness', m.admin_part_steadiness, m.admin_part_steadiness_hint],
		['bonus', m.admin_part_bonus, m.admin_part_bonus_hint]
	];

	function setScoring(scoring: Partial<ScoringSettings>) {
		room?.send({ type: 'scoring', scoring });
	}
</script>

<section class="card scoring" aria-labelledby="scoring-title">
	<h2 id="scoring-title">{m.admin_scoring_title()}</h2>
	{#if live}
		<label class="check">
			<input type="checkbox" checked={live.scoring.tune} onchange={(event) => setScoring({ tune: event.currentTarget.checked })} />
			<span>{m.admin_find_tune()} <span class="note">{m.admin_find_tune_note()}</span></span>
		</label>
		<label class="check">
			<input type="checkbox" checked={live.scoring.enabled} disabled={!live.scoring.tune} onchange={(event) => setScoring({ enabled: event.currentTarget.checked })} />
			<span>{m.admin_score_songs()} <span class="note">{m.admin_score_songs_note()}</span></span>
		</label>
		{#if scoringOn(live.scoring)}
			<label class="check">
				<input type="checkbox" checked={live.scoring.phoneMics} onchange={(event) => setScoring({ phoneMics: event.currentTarget.checked })} />
				<span>{m.admin_phone_mics()} <span class="note">{m.admin_phone_mics_note()}</span></span>
			</label>
			<div class="group" role="group" aria-label={m.admin_how_strict()}>
				{#each STRICTNESS_CHOICES as [value, label, hint] (value)}
					<button
						class="btn ghost stacked"
						class:selected={live.scoring.strictness === value}
						aria-pressed={live.scoring.strictness === value}
						onclick={() => setScoring({ strictness: value })}>{label()}<span class="note">{hint()}</span></button
					>
				{/each}
			</div>
			<label class="check">
				<input type="checkbox" checked={live.scoring.octaveFree} onchange={(event) => setScoring({ octaveFree: event.currentTarget.checked })} />
				<span>{m.admin_octave_free()} <span class="note">{m.admin_octave_free_note()}</span></span>
			</label>
			<span class="note">{m.admin_score_parts()}</span>
			{#each SCORE_PARTS as [part, label, hint] (part)}
				<label class="check">
					<input type="checkbox" checked={live.scoring[part]} onchange={(event) => setScoring({ [part]: event.currentTarget.checked })} />
					<span>{label()} <span class="note">{hint()}</span></span>
				</label>
			{/each}
		{/if}
		<span class="note">{m.admin_scoring_note()}</span>
	{/if}
</section>

<style>
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.check input {
		width: 1.25rem;
		height: 1.25rem;
		flex: none;
		accent-color: var(--accent);
	}
	.group {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.btn.stacked {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		text-align: left;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}
</style>
