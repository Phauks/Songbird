<script lang="ts">
	// Speaker tone, a section of Mics and speakers (MicsPlace.svelte). It was the Sound section of
	// Settings (approved "One place for settings" mockup, 2026-12-05) until Trevor approved the Mics
	// and speakers mockup on 2026-12-10 (https://claude.ai/artifact/6ThoZcrBrbknJQw8VuScLK).
	// Speaker tone only: Even volume and Key and tempo have no settings (Trevor, 2026-12-06, "Remove all
	// six"). The mixer keeps the faders and the Key and Tempo strips, the things the host changes during a song.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SpeakerTone from '#lib/ui/SpeakerTone.svelte';
	import { SlidersHorizontal } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
</script>

<section class="card sound-settings" aria-labelledby="sound-settings-title">
	<CardTitle id="sound-settings-title" icon={SlidersHorizontal}>{m.sound_speaker_tone()}</CardTitle>
	<SpeakerTone {room} {live} />
</section>
