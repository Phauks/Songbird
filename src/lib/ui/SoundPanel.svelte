<script lang="ts">
	// Admin's "Sound" card, from the approved Sound controls mockups (2026-12-03,
	// https://claude.ai/artifact/SHYVtxKNYqwqQyFww1HLx8): even out song volume, how loud, and what
	// happens to very quiet songs, then mics through the speakers (MicMonitorPanel). Every step can be
	// switched off (Trevor, 2026-12-03).
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Switch from '#lib/ui/kit/Switch.svelte';
	import MicMonitorPanel from '#lib/ui/MicMonitorPanel.svelte';
	import type { RoomState } from '#lib/core/queue.ts';
	import { m } from '#lib/paraglide/messages.js';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { songLevel, type LoudnessTarget, type QuietSongMode, type SoundSettings } from '#lib/core/sound.ts';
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

<section class="card sound" aria-labelledby="sound-title">
	<CardTitle id="sound-title" icon={Volume2}>{m.sound_title()}</CardTitle>

	<div class="row">
		<div class="text">
			<strong id="even-title">{m.sound_even_title()}</strong>
			<span class="note">{m.sound_even_note()}</span>
		</div>
		<Switch
			checked={sound.evenVolume}
			labelledby="even-title"
			onclick={() => set({ evenVolume: !sound.evenVolume })}
		/>
	</div>

	{#if sound.evenVolume}
		<Choices
			title={m.sound_how_loud()}
			look="tiles"
			min="6rem"
			value={sound.target}
			items={TARGETS.map((option) => ({ value: option.value, label: option.label(), detail: m.sound_lufs({ value: option.value }) }))}
			onpick={(target) => set({ target })}
		/>

		<Choices
			title={m.sound_very_quiet()}
			look="tiles"
			min="10rem"
			align="start"
			value={sound.quietSongs}
			items={QUIET.map((option) => ({ value: option.value, label: option.label(), detail: option.detail() }))}
			onpick={(quietSongs) => set({ quietSongs })}
		/>
	{/if}
	{#if playing && nowLine}
		<div class="now">
			<span class="label">{m.sound_now_playing()}</span>
			<span dir="auto">{m.stage_title_artist({ title: playing.song.title, artist: playing.song.artist })}</span>
			<span class="note">{nowLine}</span>
		</div>
	{/if}
	<p class="note">{m.sound_measured_note()}</p>

	<MicMonitorPanel {room} {live} />
</section>

<style>
	.sound {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.now {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.label {
		font-weight: 700;
		color: var(--text-soft);
		font-size: 0.9rem;
	}
</style>
