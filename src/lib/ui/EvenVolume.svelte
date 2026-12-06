<script lang="ts">
	// Even out song volume, in Settings under Sound (approved "One place for settings" mockup,
	// 2026-12-05, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro; first
	// drawn in the Sound controls mockups, 2026-12-03, https://claude.ai/artifact/SHYVtxKNYqwqQyFww1HLx8):
	// how loud, and what happens to very quiet songs. Even volume is always on, with no switch (Trevor,
	// 2026-12-05: "Remove 13, keep 5").
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { songLevel, type LoudnessTarget, type QuietSongMode, type SoundSettings } from '#lib/core/sound/sound.ts';
	import { songLevelText } from '#lib/client/words.ts';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const TARGETS: { value: LoudnessTarget; label: () => string }[] = [
		{ value: -20, label: m.sound_target_quieter },
		{ value: -18, label: m.sound_target_standard },
		{ value: -16, label: m.sound_target_louder },
		{ value: -14, label: m.sound_target_loudest }
	];
	const QUIET: { value: QuietSongMode; label: () => string; detail: () => string }[] = [
		{ value: 'clip-safe', label: m.sound_quiet_clip_safe, detail: m.sound_quiet_clip_safe_detail },
		{ value: 'limiter', label: m.sound_quiet_limiter, detail: m.sound_quiet_limiter_detail }
	];

	const sound = $derived(live.sound);
	const playing = $derived(live.nowPlaying);
	const prep = $derived(playing ? room?.prep[playing.song.id] : undefined);
	const nowLine = $derived(playing && prep?.playable ? songLevelText(prep.loudness ?? null, songLevel(prep.loudness ?? null, sound)) : null);

	function set(change: Partial<SoundSettings>) {
		room?.send({ type: 'sound', sound: change });
	}
</script>

<SettingGroup title={m.settings_even_volume()} note={m.sound_measured_note()}>
	<SettingRow title={m.sound_how_loud()}>
		<Choices
			label={m.sound_how_loud()}
			look="segments"
			value={sound.target}
			items={TARGETS.map((option) => ({ value: option.value, label: option.label(), detail: m.sound_lufs({ value: option.value }) }))}
			onpick={(target) => set({ target })}
		/>
	</SettingRow>
	<SettingRow title={m.sound_very_quiet()} wide>
		<Choices
			label={m.sound_very_quiet()}
			look="segments"
			value={sound.quietSongs}
			items={QUIET.map((option) => ({ value: option.value, label: option.label(), detail: option.detail() }))}
			onpick={(quietSongs) => set({ quietSongs })}
		/>
	</SettingRow>
	{#if playing && nowLine}
		<SettingRow title={m.sound_now_playing()} note={`${m.stage_title_artist({ title: playing.song.title, artist: playing.song.artist })} · ${nowLine}`} />
	{/if}
</SettingGroup>
