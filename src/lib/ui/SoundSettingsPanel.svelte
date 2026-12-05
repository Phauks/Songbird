<script lang="ts">
	// Settings, Sound section (approved "One place for settings" mockup, Trevor 2026-12-05: "all
	// advanced settings should be combined together", https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro):
	// even volume, then the key and tempo settings. The mixer keeps the faders and the Key and Tempo
	// strips, the things the host changes during a song.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import EvenVolume from '#lib/ui/EvenVolume.svelte';
	import KeyTempoSettings from '#lib/ui/KeyTempoSettings.svelte';
	import { SlidersHorizontal } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
</script>

<section class="card sound-settings" aria-labelledby="sound-settings-title">
	<CardTitle id="sound-settings-title" icon={SlidersHorizontal}>{m.settings_sound()}</CardTitle>
	<h3>{m.settings_even_volume()}</h3>
	<EvenVolume {room} {live} />
	<h3>{m.mix_key_tempo()}</h3>
	<KeyTempoSettings {room} {live} />
</section>

<style>
	.sound-settings {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
</style>
