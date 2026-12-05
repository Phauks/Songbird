<script lang="ts">
	// Key and tempo settings, in Settings under Sound; the Key and Tempo strips stay in the mixer
	// (approved "One place for settings" mockup, 2026-12-05, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro;
	// first drawn in the key and tempo controls mockup, 2026-12-03,
	// https://claude.ai/artifact/E6Ekvj947F7R8HuZRKSZW1, board B). Every step can be
	// switched off (Trevor, 2026-12-03); with the top switch off the stage plays the stems as they
	// are, with no stretcher loaded (key-tempo.ts transportKind).
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { rangeChoices, type KeyTempoEngine, type KeyTempoSettings } from '#lib/core/playback/key-tempo.ts';
	import { formatDecimal } from '#lib/client/language.svelte.ts';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const settings = $derived(live.keyTempo);
	const choices = rangeChoices();

	type Flag = 'key' | 'tempo' | 'keepDrums' | 'formant' | 'limiter';
	const FLAGS: { flag: Flag; title: () => string; note?: () => string }[] = [
		{ flag: 'key', title: m.keytempo_key },
		{ flag: 'tempo', title: m.keytempo_tempo },
		{ flag: 'keepDrums', title: m.keytempo_drums, note: m.keytempo_drums_note },
		{ flag: 'formant', title: m.keytempo_formant, note: m.keytempo_formant_note },
		{ flag: 'limiter', title: m.keytempo_limiter, note: m.keytempo_limiter_note }
	];
	const ENGINES = $derived<{ value: KeyTempoEngine; label: string }[]>([
		{ value: 'live', label: m.keytempo_engine_live() },
		{ value: 'live-light', label: m.keytempo_engine_light() }
	]);

	function set(change: Partial<KeyTempoSettings>) {
		room?.send({ type: 'keyTempo', keyTempo: change });
	}
	const rate = (value: number) => m.admin_tempo_value({ rate: formatDecimal(value, 2) });
</script>

<SettingGroup title={m.mix_key_tempo()}>
	<SwitchRow title={m.keytempo_enabled()} note={m.keytempo_enabled_note()} checked={settings.enabled} onclick={() => set({ enabled: !settings.enabled })} />
	{#each FLAGS as item (item.flag)}
		<SwitchRow
			sub
			dim={!settings.enabled}
			disabled={!settings.enabled}
			title={item.title()}
			note={item.note?.()}
			checked={settings[item.flag]}
			onclick={() => set({ [item.flag]: !settings[item.flag] })}
		/>
	{/each}
	<SettingRow sub dim={!settings.enabled} title={m.keytempo_engine()} note={m.keytempo_engine_note()}>
		<Choices label={m.keytempo_engine()} look="segments" disabled={!settings.enabled} items={ENGINES} value={settings.engine} onpick={(engine) => set({ engine })} />
	</SettingRow>
	<SettingRow sub dim={!settings.enabled} title={m.keytempo_key_range()}>
		{#snippet children(id)}
			<select aria-labelledby={id} disabled={!settings.enabled} value={settings.keyRange} onchange={(event) => set({ keyRange: Number(event.currentTarget.value) })}>
				{#each choices.keyRange as value (value)}
					<option {value}>{m.keytempo_semitones({ count: value })}</option>
				{/each}
			</select>
		{/snippet}
	</SettingRow>
	<SettingRow sub dim={!settings.enabled} title={m.keytempo_slowest()}>
		{#snippet children(id)}
			<select aria-labelledby={id} disabled={!settings.enabled} value={settings.minRate} onchange={(event) => set({ minRate: Number(event.currentTarget.value) })}>
				{#each choices.minRate as value (value)}
					<option {value}>{rate(value)}</option>
				{/each}
			</select>
		{/snippet}
	</SettingRow>
	<SettingRow sub dim={!settings.enabled} title={m.keytempo_fastest()}>
		{#snippet children(id)}
			<select aria-labelledby={id} disabled={!settings.enabled} value={settings.maxRate} onchange={(event) => set({ maxRate: Number(event.currentTarget.value) })}>
				{#each choices.maxRate as value (value)}
					<option {value}>{rate(value)}</option>
				{/each}
			</select>
		{/snippet}
	</SettingRow>
</SettingGroup>
