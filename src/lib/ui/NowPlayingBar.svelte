<script lang="ts">
	// A slim now-playing bar on top of Sound, so the host can pause or move to the next singer
	// while mixing (approved "Sound with the mixer" mockup, 2026-12-04,
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro). The full player stays on Room.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { singerNames } from '#lib/client/words.ts';
	import { formatDuration, type RoomConnection } from '#lib/client/room.svelte.ts';
	import { Pause, Play, SkipForward } from '#lib/ui/icons.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const paused = $derived(!!live?.playback && live.playback.pausedAt !== null);
</script>

{#if live?.nowPlaying}
	{@const entry = live.nowPlaying}
	<section class="card bar" aria-label={m.sound_now_playing()}>
		<SongArt song={entry.song} size={48} radius={10} />
		<div class="np">
			<strong dir="auto">{entry.song.title}</strong>
			<span class="sub" dir="auto">
				{(paused ? m.now_bar_paused : m.now_bar_line)({
					artist: entry.song.artist,
					singers: singerNames(entry),
					elapsed: formatDuration(room?.elapsed ?? 0),
					length: formatDuration(room?.playLength ?? entry.song.duration)
				})}
			</span>
		</div>
		<button class="round play" aria-label={paused ? m.admin_resume() : m.admin_pause()} onclick={() => room?.send({ type: paused ? 'resume' : 'pause' })}>
			{#if paused}<Play size={22} aria-hidden="true" />{:else}<Pause size={22} aria-hidden="true" />{/if}
		</button>
		<button class="round" aria-label={live.queue.length ? m.admin_next_singer() : m.admin_end_song()} onclick={() => room?.send({ type: 'next' })}>
			<SkipForward size={22} aria-hidden="true" />
		</button>
	</section>
{/if}

<style>
	.bar {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		padding: 0.6rem 0.85rem;
	}
	.np {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
	}
	.np strong {
		font-family: var(--font-display);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sub {
		color: var(--muted);
		font-size: var(--text-note);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.round {
		flex: none;
		width: var(--tap);
		height: var(--tap);
		border-radius: var(--radius-pill);
		border: 1px solid var(--border-strong);
		background: transparent;
		color: var(--text);
		display: grid;
		place-items: center;
		cursor: pointer;
	}
	.round.play {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
	}
</style>
