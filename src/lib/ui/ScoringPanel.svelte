<script lang="ts">
	// Pitch and scoring (approved pitch and scoring mockups, 2026-12-03): finding the tune, scoring,
	// guest device mics, difficulty, octave-free, and which parts of the score count. A section of
	// Settings: it is set once and works without any game (Games layout mockup, 2026-12-10).
	import type { RoomState } from '#lib/core/room/queue.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import type { Strictness } from '#lib/core/singing/scoring.ts';
	import { scoringOn, type ScoringSettings } from '#lib/core/singing/live-score.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const scoring = $derived(live.scoring);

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

	function setScoring(change: Partial<ScoringSettings>) {
		room?.send({ type: 'scoring', scoring: change });
	}
</script>

<section class="card scoring" aria-labelledby="scoring-title">
	<CardTitle id="scoring-title">{m.admin_scoring_title()}</CardTitle>
	<SettingGroup note={m.admin_scoring_note()}>
		<SwitchRow title={m.admin_find_tune()} note={m.admin_find_tune_note()} checked={scoring.tune} onclick={() => setScoring({ tune: !scoring.tune })} />
		<SwitchRow title={m.admin_score_songs()} note={m.admin_score_songs_note()} checked={scoring.enabled} disabled={!scoring.tune} dim={!scoring.tune} onclick={() => setScoring({ enabled: !scoring.enabled })} />
		{#if scoringOn(scoring)}
			<SwitchRow sub title={m.admin_phone_mics()} note={m.admin_phone_mics_note()} checked={scoring.phoneMics} onclick={() => setScoring({ phoneMics: !scoring.phoneMics })} />
			<SettingRow sub title={m.admin_how_strict()}>
				<Choices
					label={m.admin_how_strict()}
					value={scoring.strictness}
					items={STRICTNESS_CHOICES.map(([value, label, hint]) => ({ value, label: label(), detail: hint() }))}
					onpick={(strictness) => setScoring({ strictness })}
				/>
			</SettingRow>
			<SwitchRow sub title={m.admin_octave_free()} note={m.admin_octave_free_note()} checked={scoring.octaveFree} onclick={() => setScoring({ octaveFree: !scoring.octaveFree })} />
		{/if}
	</SettingGroup>
	{#if scoringOn(scoring)}
		<SettingGroup title={m.admin_score_parts()}>
			{#each SCORE_PARTS as [part, label, hint] (part)}
				<SwitchRow title={label()} note={hint()} checked={scoring[part]} onclick={() => setScoring({ [part]: !scoring[part] })} />
			{/each}
		</SettingGroup>
	{/if}
</section>
