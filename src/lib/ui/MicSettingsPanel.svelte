<script lang="ts">
	// Mic setup, a section of Mics and speakers (MicsPlace.svelte; it was the Mics section of Settings
	// from the approved "One place for settings" mockup, 2026-12-05, until Trevor, 2026-12-10: "mics
	// should use same as well. combine with a speakers setting area perhaps?"): Mic setup for this
	// device, then each wired mic's sound settings, one mic at a time. The Mics section keeps the mic
	// faders, presets and Play through speakers.
	import MicIcon from '@lucide/svelte/icons/mic';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { micPick, sharedSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { micName } from '#lib/ui/mics.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import MicSetup from '#lib/ui/MicSetup.svelte';
	import MicTone from '#lib/ui/MicTone.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const wired = $derived(live.mics.filter((mic) => mic.kind === 'wired'));
	const picked = $derived(wired.find((mic) => mic.id === micPick.id) ?? wired[0] ?? null);
</script>

<section class="card mic-settings" aria-labelledby="mic-settings-title">
	<CardTitle id="mic-settings-title" icon={MicIcon}>{m.mix_mic_setup()}</CardTitle>

	{#if sharedSpeakers.current}
		<MicSetup {room} {live} speakers={sharedSpeakers.current} />
	{/if}

	<SettingGroup title={m.settings_each_mic()} note={picked ? undefined : m.monitor_no_wired()}>
		{#if picked}
			{#if wired.length > 1}
				<SettingRow title={m.settings_pick_mic()}>
					<Choices
						label={m.settings_pick_mic()}
						look="segments"
						value={picked.id}
						items={wired.map((mic) => ({ value: mic.id, label: micName(mic) }))}
						onpick={(id) => (micPick.id = id)}
					/>
				</SettingRow>
			{/if}
			{#key picked.id}<MicTone {room} {live} mic={picked} />{/key}
		{/if}
	</SettingGroup>
</section>
