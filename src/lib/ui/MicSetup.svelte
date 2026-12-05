<script lang="ts">
	// Mic setup, folded under the mic cards of the Mix card (approved "Sound with the mixer" mockup,
	// 2026-12-04, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): this device's mic inputs and
	// delay check, then where the mics come out of the speakers, the feedback guard and the delay
	// test, then a note for each guest device mic (scored only, never heard).
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import LaptopMics from '#lib/ui/LaptopMics.svelte';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { MicSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { micTitle } from '#lib/ui/mics.ts';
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
