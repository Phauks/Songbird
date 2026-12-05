<script lang="ts">
	// Mic setup, folded under the mic cards of the Mix card (approved "Sound with the mixer" mockup,
	// 2026-12-04, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): this device's mic inputs and
	// delay check, then where the mics come out of the speakers, the feedback guard and the delay
	// test, then a note for each guest device mic (scored only, never heard). The feedback guard's cuts,
	// Safety limiter and Lower music for speech come from the approved "New sound controls" mockup
	// (Trevor, 2026-12-05, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro#page-soundcontrols).
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import LaptopMics from '#lib/ui/LaptopMics.svelte';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { MicSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { micName, micTitle } from '#lib/ui/mics.ts';
	import { formatList } from '#lib/client/language.svelte.ts';
	import { DUCK_DEPTHS, duckMic, type DuckDepth } from '#lib/core/sound/talk-over.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import { monitorDelayText } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		speakers,
		output = $bindable(null)
	}: {
		room: RoomConnection | null;
		live: RoomState;
		speakers: MicSpeakers;
		/** The output list, so a warning can move focus to it. */
		output?: HTMLSelectElement | null;
	} = $props();

	const settings = $derived(speakers.settings);
	const phones = $derived(live.mics.filter((mic) => mic.kind === 'phone'));
	const wired = $derived(live.mics.filter((mic) => mic.kind === 'wired'));
	/** The notes the feedback guard cut on each wired mic, as words. */
	const cuts = $derived(
		formatList(
			wired.map((mic) => {
				const count = speakers.status?.mics.find((item) => item.id === mic.id)?.cuts ?? 0;
				return count ? m.monitor_cuts_mic({ mic: micName(mic), count }) : m.monitor_cuts_none({ mic: micName(mic) });
			})
		)
	);
	const DEPTH_LABELS: Record<DuckDepth, () => string> = { little: m.monitor_duck_little, half: m.monitor_duck_half, lot: m.monitor_duck_lot };
	const anyCuts = $derived(!!speakers.status?.mics.some((mic) => mic.cuts > 0));
</script>

<SettingGroup title={m.mix_mic_setup()} note={m.monitor_note()}>
	{#if room}<LaptopMics {room} mics={live.mics} />{/if}
	{#if speakers.here}
		<SettingRow title={m.monitor_output()}>
			{#snippet children(id)}
				<select aria-labelledby={id} bind:this={output} value={settings.output ?? ''} onchange={(event) => speakers.change({ output: event.currentTarget.value || null })}>
					<option value="">{m.monitor_same_as_music()}</option>
					{#each speakers.outputs as name (name)}
						<option value={name}>{name}</option>
					{/each}
					{#if settings.output && !speakers.outputs.includes(settings.output)}
						<option value={settings.output}>{m.monitor_output_missing({ name: settings.output })}</option>
					{/if}
				</select>
			{/snippet}
		</SettingRow>
		<SwitchRow
			title={m.monitor_howl_guard()}
			note={m.monitor_howl_guard_note()}
			checked={settings.howlGuard}
			onclick={() => speakers.change({ howlGuard: !settings.howlGuard })}
		/>
		{#if settings.howlGuard && wired.length}
			<SettingRow title={m.monitor_cuts()} note={cuts} sub>
				<button class="btn ghost" disabled={!anyCuts} onclick={() => speakers.clearCuts()}>{m.monitor_clear_cuts()}</button>
			</SettingRow>
		{/if}
		<SwitchRow
			title={m.monitor_limiter()}
			note={m.monitor_limiter_note()}
			checked={settings.limiter}
			onclick={() => speakers.change({ limiter: !settings.limiter })}
		/>
		{#if wired.length}
			<SwitchRow
				title={m.monitor_duck()}
				note={m.monitor_duck_note()}
				checked={settings.duck.on}
				onclick={() => speakers.change({ duck: { on: !settings.duck.on } })}
			/>
			{#if settings.duck.on}
				<SettingRow title={m.monitor_duck_mic()} sub>
					{#snippet children(id)}
						<select aria-labelledby={id} value={duckMic(settings.duck, live.mics)?.id ?? ''} onchange={(event) => speakers.change({ duck: { mic: event.currentTarget.value } })}>
							{#each wired as mic (mic.id)}
								<option value={mic.id}>{mic.singer ? `${micName(mic)} ${m.monitor_singer({ singer: mic.singer })}` : micName(mic)}</option>
							{/each}
						</select>
					{/snippet}
				</SettingRow>
				<SettingRow title={m.monitor_duck_level()} sub>
					<Choices
						label={m.monitor_duck_level()}
						look="segments"
						value={settings.duck.depth}
						items={DUCK_DEPTHS.map((depth) => ({ value: depth, label: DEPTH_LABELS[depth]() }))}
						onpick={(depth) => speakers.change({ duck: { depth } })}
					/>
				</SettingRow>
			{/if}
		{/if}
		<SettingRow title={monitorDelayText(speakers.delay)}>
			<button class="btn ghost" disabled={speakers.testing} onclick={() => speakers.testDelay()}>
				{speakers.testing ? m.monitor_testing() : m.monitor_test_delay()}
			</button>
		</SettingRow>
	{/if}
	{#each phones as mic (mic.id)}
		<SettingRow title={micTitle(mic)} note={mic.singer ? `${m.monitor_singer({ singer: mic.singer })} · ${m.monitor_phone_note()}` : m.monitor_phone_note()}>
			<Smartphone size={20} aria-hidden="true" />
		</SettingRow>
	{/each}
</SettingGroup>
