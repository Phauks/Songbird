<script lang="ts">
	// One wired mic's sound settings, in Settings under Mics (approved "One place for settings"
	// mockup, Trevor 2026-12-05: "all advanced settings should be combined together"): reverb size,
	// echo speed, evening out, cut rumble and clearer voice, and a button that copies them to every
	// mic. Its Level, Reverb and Echo faders stay in the mixer.
	import type { Mic, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { COMPRESSION, ECHO_SPEEDS, SPACES, fineTuneChange, fxFor, type MicFx } from '#lib/core/sound/mic-fx.ts';
	import { COMPRESSION_LABELS, SPACE_LABELS, SPEED_LABELS } from '#lib/ui/mics.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import { Copy } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live, mic }: { room: RoomConnection | null; live: RoomState; mic: Mic } = $props();

	const fx = $derived(fxFor(live.sound.mics, mic.id));
	const wired = $derived(live.mics.filter((item) => item.kind === 'wired'));

	function change(partial: Partial<MicFx>) {
		room?.send({ type: 'sound', sound: { mics: { fx: { [mic.id]: partial } } } });
	}

	function copyToAll() {
		const { volume: _volume, ...rest } = fx;
		room?.send({
			type: 'sound',
			sound: { mics: { fx: Object.fromEntries(wired.filter((item) => item.id !== mic.id).map((item) => [item.id, rest])) } }
		});
	}
</script>

<!-- Rows of the Each mic group (MicSettingsPanel.svelte). -->
<SettingRow title={m.mix_reverb_size()}>
	<Choices
		label={m.mix_reverb_size()}
		look="segments"
		value={fx.space}
		items={SPACES.map((space) => ({ value: space, label: SPACE_LABELS[space]() }))}
		onpick={(space) => change(fineTuneChange(fx, { space }))}
	/>
</SettingRow>
<SettingRow title={m.monitor_echo_speed()}>
	<Choices
		label={m.monitor_echo_speed()}
		look="segments"
		value={fx.echoSpeed}
		items={ECHO_SPEEDS.map((speed) => ({ value: speed, label: SPEED_LABELS[speed]() }))}
		onpick={(echoSpeed) => change(fineTuneChange(fx, { echoSpeed }))}
	/>
</SettingRow>
<SettingRow title={m.monitor_evening_out()}>
	<Choices
		label={m.monitor_evening_out()}
		look="segments"
		value={fx.compressor}
		items={COMPRESSION.map((item) => ({ value: item, label: COMPRESSION_LABELS[item]() }))}
		onpick={(compressor) => change({ compressor })}
	/>
</SettingRow>
<SwitchRow title={m.monitor_cut_rumble()} note={m.monitor_cut_rumble_note()} checked={fx.lowCut} onclick={() => change({ lowCut: !fx.lowCut })} />
<SwitchRow title={m.monitor_clearer()} note={m.monitor_clearer_note()} checked={fx.presence} onclick={() => change({ presence: !fx.presence })} />
{#if wired.length > 1}
	<div class="copy"><button class="btn ghost" onclick={copyToAll}><Copy size={18} aria-hidden="true" />{m.monitor_copy_all()}</button></div>
{/if}

<style>
	.copy {
		display: flex;
	}
</style>
