<script lang="ts">
	// Key and tempo settings, in Settings under Sound; the Key and Tempo strips stay in the mixer
	// (approved "One place for settings" mockup, 2026-12-05, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro;
	// first drawn in the key and tempo controls mockup, 2026-12-03,
	// https://claude.ai/artifact/E6Ekvj947F7R8HuZRKSZW1, board B). Key and tempo is
	// always on, and so is its limiter (Trevor, 2026-12-05: "Remove 13, keep 5"). Key and tempo
	// always reach their widest, with no range settings (Trevor, 2026-12-06).
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { KeyTempoSettings } from '#lib/core/playback/key-tempo.ts';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const settings = $derived(live.keyTempo);

	type Flag = 'key' | 'tempo' | 'keepDrums' | 'formant';
	const FLAGS: { flag: Flag; title: () => string; note?: () => string }[] = [
		{ flag: 'key', title: m.keytempo_key },
		{ flag: 'tempo', title: m.keytempo_tempo },
		{ flag: 'keepDrums', title: m.keytempo_drums, note: m.keytempo_drums_note },
		{ flag: 'formant', title: m.keytempo_formant, note: m.keytempo_formant_note }
	];

	function set(change: Partial<KeyTempoSettings>) {
		room?.send({ type: 'keyTempo', keyTempo: change });
	}
</script>

<SettingGroup title={m.mix_key_tempo()}>
	{#each FLAGS as item (item.flag)}
		<SwitchRow
			title={item.title()}
			note={item.note?.()}
			checked={settings[item.flag]}
			onclick={() => set({ [item.flag]: !settings[item.flag] })}
		/>
	{/each}
</SettingGroup>
