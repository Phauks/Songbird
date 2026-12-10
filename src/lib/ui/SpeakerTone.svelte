<script lang="ts">
	// Speaker tone in Mics and speakers, under Speakers (approved "New sound controls" mockup, Trevor 2026-12-05,
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro#page-soundcontrols): Bass and Treble for the
	// songs and the mics together, for small speakers that lack bass or a room that booms. Both at 0
	// change nothing (talk-over.ts).
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { SPEAKER_TONE_DB, type SpeakerTone } from '#lib/core/sound/talk-over.ts';
	import { formatSigned } from '#lib/client/language.svelte.ts';
	import CenterSlider from '#lib/ui/kit/CenterSlider.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const tone = $derived(live.sound.speakerTone);
	const change = (speakerTone: Partial<SpeakerTone>) => room?.send({ type: 'sound', sound: { speakerTone } });
	const dbText = (value: number) => m.monitor_input_db({ db: formatSigned(value) });
</script>

<SettingGroup title={m.sound_speaker_tone()} note={m.sound_speaker_tone_note()}>
	<SettingRow title={m.monitor_bass()} note={m.sound_speaker_bass_note()}>
		{#snippet children(id)}
			<CenterSlider labelledby={id} value={tone.bass} limit={SPEAKER_TONE_DB} less={m.monitor_less()} more={m.monitor_more()} valueText={dbText} onchange={(bass) => change({ bass })} />
		{/snippet}
	</SettingRow>
	<SettingRow title={m.monitor_treble()}>
		{#snippet children(id)}
			<CenterSlider labelledby={id} value={tone.treble} limit={SPEAKER_TONE_DB} less={m.monitor_less()} more={m.monitor_more()} valueText={dbText} onchange={(treble) => change({ treble })} />
		{/snippet}
	</SettingRow>
</SettingGroup>
