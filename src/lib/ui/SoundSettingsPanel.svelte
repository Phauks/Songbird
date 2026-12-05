<script lang="ts">
	// Settings, Sound section (approved "One place for settings" mockup, Trevor 2026-12-05: "all
	// advanced settings should be combined together", https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro):
	// even volume, Speaker tone, then the key and tempo settings. The mixer keeps the faders and the Key and Tempo
	// strips, the things the host changes during a song.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import EvenVolume from '#lib/ui/EvenVolume.svelte';
	import KeyTempoSettings from '#lib/ui/KeyTempoSettings.svelte';
	import SpeakerTone from '#lib/ui/SpeakerTone.svelte';
	import { SlidersHorizontal } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
</script>

<section class="card sound-settings" aria-labelledby="sound-settings-title">
	<CardTitle id="sound-settings-title" icon={SlidersHorizontal}>{m.settings_sound()}</CardTitle>
	<EvenVolume {room} {live} />
	<SpeakerTone {room} {live} />
	<KeyTempoSettings {room} {live} />
</section>
