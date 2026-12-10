<script lang="ts">
	// Admin's Scoring card (approved pitch and scoring mockups, 2026-12-03): finding the tune,
	// scoring, phone mics, strictness, octave-free, and which parts of the score count.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import type { Strictness } from '#lib/core/singing/scoring.ts';
	import { scoringOn, type ScoringSettings } from '#lib/core/singing/live-score.ts';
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
	<CardTitle id="scoring-title">{m.admin_scoring_title()}</CardTitle>
	{#if live}
		<Checkbox checked={live.scoring.tune} note={m.admin_find_tune_note()} onchange={(checked) => setScoring({ tune: checked })}>{m.admin_find_tune()}</Checkbox>
		<Checkbox checked={live.scoring.enabled} disabled={!live.scoring.tune} note={m.admin_score_songs_note()} onchange={(checked) => setScoring({ enabled: checked })}>{m.admin_score_songs()}</Checkbox>
		{#if scoringOn(live.scoring)}
			<Checkbox checked={live.scoring.phoneMics} note={m.admin_phone_mics_note()} onchange={(checked) => setScoring({ phoneMics: checked })}>{m.admin_phone_mics()}</Checkbox>
			<Choices
				label={m.admin_how_strict()}
				value={live.scoring.strictness}
				items={STRICTNESS_CHOICES.map(([value, label, hint]) => ({ value, label: label(), detail: hint() }))}
				onpick={(strictness) => setScoring({ strictness })}
			/>
			<Checkbox checked={live.scoring.octaveFree} note={m.admin_octave_free_note()} onchange={(checked) => setScoring({ octaveFree: checked })}>{m.admin_octave_free()}</Checkbox>
			<span class="note">{m.admin_score_parts()}</span>
			{#each SCORE_PARTS as [part, label, hint] (part)}
				<Checkbox checked={live.scoring[part]} note={hint()} onchange={(checked) => setScoring({ [part]: checked })}>{label()}</Checkbox>
			{/each}
		{/if}
		<span class="note">{m.admin_scoring_note()}</span>
	{/if}
</section>

<style>
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
