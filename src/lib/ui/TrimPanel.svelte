<script lang="ts">
	// Intros, breaks and length (approved trim mockups, 2026-12-03): long intros and breaks, song
	// length, count-in, crossfade, lead-in, fade out, and the other cuts. Every cut can be off. A
	// section of Settings (approved "One place for settings" mockup, 2026-12-05).
	import type { RoomState } from '#lib/core/room/queue.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import type { TrimChoice, TrimSettings } from '#lib/core/playback/trim.ts';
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
		<SettingGroup title={m.trim_group_cuts()}>
			<SettingRow title={m.admin_long_intros({ seconds: trim.longGap })}>
				<Choices look="segments" label={m.admin_long_intros_label()} value={trim.intro} items={CHOICES.map(([value, label]) => ({ value, label: label() }))} onpick={(value) => setTrim({ intro: value })} />
			</SettingRow>
			<SettingRow title={m.admin_long_breaks({ seconds: trim.longGap })}>
				<Choices look="segments" label={m.admin_long_breaks_label()} value={trim.breaks} items={CHOICES.map(([value, label]) => ({ value, label: label() }))} onpick={(value) => setTrim({ breaks: value })} />
			</SettingRow>
			<SettingRow title={m.admin_length_new()}>
				{#snippet children(id)}
					<select aria-labelledby={id} value={lengthKey(trim.length)} onchange={(event) => setTrim({ length: lengthFrom(event.currentTarget.value) })}>
						{#each LENGTHS as [label, value] (value)}<option value={lengthKey(value)}>{label()}</option>{/each}
					</select>
				{/snippet}
			</SettingRow>
			<SwitchRow title={m.admin_drop_repeats()} checked={trim.dropRepeats} onclick={() => setTrim({ dropRepeats: !trim.dropRepeats })} />
			<SwitchRow title={m.admin_snap_bars()} checked={trim.snapToBars} onclick={() => setTrim({ snapToBars: !trim.snapToBars })} />
			<SwitchRow title={m.admin_phone_skips()} checked={trim.phoneSkips} onclick={() => setTrim({ phoneSkips: !trim.phoneSkips })} />
		</SettingGroup>
		<SettingGroup title={m.trim_group_edges()} note={m.admin_trim_note()}>
			<SettingRow title={m.admin_count_in()}>
				<Choices look="segments" label={m.admin_count_in_label()} value={trim.countIn} items={COUNT_IN.map(([value, label]) => ({ value, label: label() }))} onpick={(value) => setTrim({ countIn: value })} />
			</SettingRow>
			<SettingRow title={m.admin_crossfade()}>
				<Choices look="segments" label={m.admin_crossfade()} value={trim.crossfade} items={CROSSFADE.map(([value, label]) => ({ value, label: label() }))} onpick={(value) => setTrim({ crossfade: value })} />
			</SettingRow>
			<SettingRow title={m.admin_lead_in()}>
				{#snippet children(id)}
					<select aria-labelledby={id} value={String(trim.leadInBars)} onchange={(event) => setTrim({ leadInBars: Number(event.currentTarget.value) })}>
						{#each [0, 1, 2, 4, 8] as bars (bars)}<option value={String(bars)}>{m.admin_bars({ count: bars })}</option>{/each}
					</select>
				{/snippet}
			</SettingRow>
			<SettingRow title={m.admin_fade_out()}>
				{#snippet children(id)}
					<select aria-labelledby={id} value={String(trim.fadeOut)} onchange={(event) => setTrim({ fadeOut: Number(event.currentTarget.value) })}>
						{#each [0, 1, 2, 4] as seconds (seconds)}<option value={String(seconds)}>{seconds === 0 ? m.admin_fade_stop() : m.admin_seconds({ seconds })}</option>{/each}
					</select>
				{/snippet}
			</SettingRow>
			<SwitchRow title={m.admin_outro_fade()} checked={trim.outroFade} onclick={() => setTrim({ outroFade: !trim.outroFade })} />
		</SettingGroup>
	{/if}
</section>
