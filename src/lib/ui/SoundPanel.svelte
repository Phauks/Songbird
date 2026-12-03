<script lang="ts">
	// Admin's "Sound" card, from the approved Sound controls mockups (2026-12-03,
	// https://claude.ai/artifact/SHYVtxKNYqwqQyFww1HLx8): even out song volume, how loud, and what
	// happens to very quiet songs, then mics through the speakers (MicMonitorPanel). Every step can be
	// switched off (Trevor, 2026-12-03).
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import MicMonitorPanel from '#lib/ui/MicMonitorPanel.svelte';
	import type { RoomState } from '#lib/core/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { songLevel, songLevelText, type LoudnessTarget, type QuietSongMode, type SoundSettings } from '#lib/core/sound.ts';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const TARGETS: { value: LoudnessTarget; label: string }[] = [
		{ value: -20, label: 'Quieter' },
		{ value: -18, label: 'Standard' },
		{ value: -16, label: 'Louder' },
		{ value: -14, label: 'Loudest' }
	];
	const QUIET: { value: QuietSongMode; label: string; detail: string }[] = [
		{ value: 'clip-safe', label: 'Never distort', detail: 'May stay a little quiet' },
		{ value: 'limiter', label: 'Bring all the way up', detail: 'A limiter catches the peaks' }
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
	<h2 id="sound-title"><Volume2 size={22} aria-hidden="true" /> Sound</h2>

	<div class="row">
		<div class="text">
			<strong id="even-title">Even out song volume</strong>
			<span class="note">Quiet songs come up, loud songs come down. Your faders still work on top.</span>
		</div>
		<button
			class="switch"
			role="switch"
			aria-checked={sound.evenVolume}
			aria-labelledby="even-title"
			onclick={() => set({ evenVolume: !sound.evenVolume })}
		>
			<span></span>
		</button>
	</div>

	{#if sound.evenVolume}
		<div class="choice">
			<span class="label" id="target-title">How loud</span>
			<div class="options four" role="group" aria-labelledby="target-title">
				{#each TARGETS as option (option.value)}
					<button
						class="option"
						class:selected={sound.target === option.value}
						aria-pressed={sound.target === option.value}
						onclick={() => set({ target: option.value })}
					>
						<strong>{option.label}</strong>
						<span>{option.value} LUFS</span>
					</button>
				{/each}
			</div>
		</div>

		<div class="choice">
			<span class="label" id="quiet-title">Very quiet songs</span>
			<div class="options two" role="group" aria-labelledby="quiet-title">
				{#each QUIET as option (option.value)}
					<button
						class="option left"
						class:selected={sound.quietSongs === option.value}
						aria-pressed={sound.quietSongs === option.value}
						onclick={() => set({ quietSongs: option.value })}
					>
						<strong>{option.label}</strong>
						<span>{option.detail}</span>
					</button>
				{/each}
			</div>
		</div>
	{/if}
	{#if playing && nowLine}
		<div class="now">
			<span class="label">Now playing</span>
			<span>{playing.song.title} · {playing.song.artist}</span>
			<span class="note">{nowLine}</span>
		</div>
	{/if}
	<p class="note">Each song is measured once while it is prepared.</p>

	<MicMonitorPanel {room} {live} />
</section>

<style>
	.sound {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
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
		font-size: 0.9rem;
	}
	.switch {
		flex: none;
		position: relative;
		width: 56px;
		height: 32px;
		min-height: var(--tap);
		border: none;
		background: transparent;
		padding: 0;
	}
	.switch::before {
		content: '';
		position: absolute;
		inset: 6px 0;
		border-radius: 16px;
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
	}
	.switch span {
		position: absolute;
		top: 50%;
		left: 4px;
		width: 24px;
		height: 24px;
		margin-top: -12px;
		border-radius: 50%;
		background: var(--faint);
		transition: left 0.15s;
	}
	.switch[aria-checked='true']::before {
		background: var(--accent);
		border-color: var(--accent);
	}
	.switch[aria-checked='true'] span {
		left: 28px;
		background: var(--accent-ink);
	}
	.now {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.choice {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.label {
		font-weight: 700;
		color: var(--text-soft);
		font-size: 0.9rem;
	}
	.options {
		display: grid;
		gap: 0.4rem;
	}
	.options.four {
		grid-template-columns: repeat(auto-fit, minmax(6rem, 1fr));
	}
	.options.two {
		grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
	}
	.option {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.1rem;
		min-height: 52px;
		padding: 0.4rem 0.6rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--surface-2);
	}
	.option.left {
		align-items: flex-start;
		text-align: left;
	}
	.option span {
		font-size: 0.8rem;
		color: var(--muted);
	}
	.option.selected {
		border: 2px solid var(--accent);
		background: var(--accent-soft);
	}
	.option.selected span {
		color: var(--pink);
	}
</style>
