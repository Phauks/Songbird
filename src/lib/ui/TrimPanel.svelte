<script lang="ts">
	// Admin's "Skip and trim" card (approved trim mockups, 2026-12-03): long intros and breaks, song
	// length, count-in, crossfade, lead-in, fade out, and the other cuts. Every cut can be off.
	import type { RoomState } from '#lib/core/queue.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import type { TrimChoice, TrimSettings } from '#lib/core/trim.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { Scissors } from '#lib/ui/icons.ts';
	import { LENGTHS, lengthFrom, lengthKey } from '#lib/ui/song-length.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const CHOICES: [TrimChoice, () => string][] = [
		['off', m.admin_choice_off],
		['button', m.admin_choice_button],
		['auto', m.admin_choice_auto]
	];

	function setTrim(trim: Partial<TrimSettings>) {
		room?.send({ type: 'trim', trim });
	}
	const COUNT_IN = [
		['off', m.admin_count_in_off],
		['dots', m.admin_count_in_dots],
		['numbers', m.admin_count_in_numbers]
	] as const;
	const CROSSFADE = [
		['beat', m.admin_crossfade_beat],
		[1, () => m.admin_seconds({ seconds: 1 })],
		['off', m.admin_crossfade_off]
	] as const;
</script>

<section class="card trim" aria-labelledby="trim-title">
	<CardTitle id="trim-title" icon={Scissors}>{m.admin_trim_title()}</CardTitle>
	{#if live}
		{@const trim = live.trim}
		<div class="setting">
			<span>{m.admin_long_intros({ seconds: trim.longGap })}</span>
			<Choices label={m.admin_long_intros_label()} value={trim.intro} items={CHOICES.map(([value, label]) => ({ value, label: label() }))} onpick={(value) => setTrim({ intro: value })} />
		</div>
		<div class="setting">
			<span>{m.admin_long_breaks({ seconds: trim.longGap })}</span>
			<Choices label={m.admin_long_breaks_label()} value={trim.breaks} items={CHOICES.map(([value, label]) => ({ value, label: label() }))} onpick={(value) => setTrim({ breaks: value })} />
		</div>
		<label class="field">
			<span>{m.admin_length_new()}</span>
			<select value={lengthKey(trim.length)} onchange={(event) => setTrim({ length: lengthFrom(event.currentTarget.value) })}>
				{#each LENGTHS as [label, value] (value)}<option value={lengthKey(value)}>{label()}</option>{/each}
			</select>
		</label>
		<div class="setting">
			<span>{m.admin_count_in()}</span>
			<Choices label={m.admin_count_in_label()} value={trim.countIn} items={COUNT_IN.map(([value, label]) => ({ value, label: label() }))} onpick={(value) => setTrim({ countIn: value })} />
		</div>
		<div class="setting">
			<span>{m.admin_crossfade()}</span>
			<Choices label={m.admin_crossfade()} value={trim.crossfade} items={CROSSFADE.map(([value, label]) => ({ value, label: label() }))} onpick={(value) => setTrim({ crossfade: value })} />
		</div>
		<label class="field">
			<span>{m.admin_lead_in()}</span>
			<select value={String(trim.leadInBars)} onchange={(event) => setTrim({ leadInBars: Number(event.currentTarget.value) })}>
				{#each [0, 1, 2, 4, 8] as bars (bars)}<option value={String(bars)}>{m.admin_bars({ count: bars })}</option>{/each}
			</select>
		</label>
		<label class="field">
			<span>{m.admin_fade_out()}</span>
			<select value={String(trim.fadeOut)} onchange={(event) => setTrim({ fadeOut: Number(event.currentTarget.value) })}>
				{#each [0, 1, 2, 4] as seconds (seconds)}<option value={String(seconds)}>{seconds === 0 ? m.admin_fade_stop() : m.admin_seconds({ seconds })}</option>{/each}
			</select>
		</label>
		<Checkbox checked={trim.outroFade} onchange={(checked) => setTrim({ outroFade: checked })}>{m.admin_outro_fade()}</Checkbox>
		<Checkbox checked={trim.dropRepeats} onchange={(checked) => setTrim({ dropRepeats: checked })}>{m.admin_drop_repeats()}</Checkbox>
		<Checkbox checked={trim.snapToBars} onchange={(checked) => setTrim({ snapToBars: checked })}>{m.admin_snap_bars()}</Checkbox>
		<Checkbox checked={trim.phoneSkips} onchange={(checked) => setTrim({ phoneSkips: checked })}>{m.admin_phone_skips()}</Checkbox>
		<p class="note">{m.admin_trim_note()}</p>
	{/if}
</section>

<style>
	.setting {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		margin-bottom: 0.9rem;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.field span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	select {
		min-height: var(--tap);
		border-radius: var(--radius);
		background: var(--surface-2);
		border: 1px solid var(--border);
		padding: 0 0.75rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
