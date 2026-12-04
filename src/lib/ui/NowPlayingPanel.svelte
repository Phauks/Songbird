<script lang="ts">
	// Admin's "Now singing" card (approved Admin mockup, 2026-12-03): the song on stage, pause,
	// restart, skip an intro or break (trim.ts), end early, and next singer.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { skipOffer } from '#lib/core/playback/trim.ts';
	import { singerNames } from '#lib/client/words.ts';
	import { formatDuration, type RoomConnection } from '#lib/client/room.svelte.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import { FastForward, SkipForward, Square } from '#lib/ui/icons.ts';
	import PrepStatus from '#lib/ui/PrepStatus.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live, hostKey }: { room: RoomConnection | null; live: RoomState | null; hostKey: string } = $props();

	const paused = $derived(!!live?.playback && live.playback.pausedAt !== null);
	/** The song on stage's map, for the Skip button (trim.ts). */
	const songMap = new SongMapFetch();
	$effect(() => songMap.follow(live?.nowPlaying?.song.id));
	const offer = $derived(live && songMap.map && !paused ? skipOffer(songMap.map, live.trim, room?.songTime ?? 0) : null);
	let endChoices = $state(false);
</script>

<section class="card now">
	{#if live?.nowPlaying}
		{@const entry = live.nowPlaying}
		<SongArt song={entry.song} size={84} radius={14} />
		<div class="np">
			<span class="eyebrow">
				{(paused ? m.admin_paused_time : m.admin_singing_time)({ elapsed: formatDuration(room?.elapsed ?? 0), length: formatDuration(room?.playLength ?? entry.song.duration) })}
			</span>
			<strong>{entry.song.title}</strong>
			<span class="sub" dir="auto">{m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}</span>
			<PrepStatus prep={room?.prep[entry.song.id]} {hostKey} title={entry.song.title} problems={room?.problems ?? []} />
		</div>
		<div class="controls">
			<button class="btn" onclick={() => room?.send({ type: paused ? 'resume' : 'pause' })}>{paused ? m.admin_resume() : m.admin_pause()}</button>
			<button class="btn" onclick={() => room?.send({ type: 'restart' })}>{m.admin_restart()}</button>
			<button class="btn skip" disabled={!offer} onclick={() => room?.send({ type: 'skip' })}>
				{#if offer?.kind === 'break'}<FastForward size={18} aria-hidden="true" />{:else}<SkipForward size={18} aria-hidden="true" />{/if}
				{offer ? (offer.kind === 'break' ? m.admin_skip_break_seconds : m.admin_skip_intro_seconds)({ seconds: Math.round(offer.seconds) }) : m.admin_skip_intro()}
			</button>
			<button class="btn" aria-expanded={endChoices} onclick={() => (endChoices = !endChoices)}>
				<Square size={16} aria-hidden="true" />{m.admin_end_early()}
			</button>
			<button class="btn primary" onclick={() => room?.send({ type: 'next' })}>
				{live.queue.length ? m.admin_next_singer() : m.admin_end_song()}
			</button>
		</div>
		{#if endChoices}
			<div class="endrow">
				<span>{m.admin_end_early_label()}</span>
				<button class="btn" onclick={() => { room?.send({ type: 'endEarly', mode: 'after-line' }); endChoices = false; }}>{m.admin_end_after_line()}</button>
				<button class="btn" onclick={() => { room?.send({ type: 'endEarly', mode: 'now' }); endChoices = false; }}>{m.admin_fade_now()}</button>
				<span class="note">{m.admin_end_early_note()}</span>
			</div>
		{/if}
	{:else}
		<div class="np">
			<span class="eyebrow">{m.admin_nobody_singing()}</span>
			<strong dir="auto">{live?.queue.length ? m.admin_up_next({ singer: live.queue[0].singer }) : m.admin_queue_empty()}</strong>
			<span class="sub">{live?.queue.length ? m.admin_start_when_ready() : m.admin_guests_add()}</span>
		</div>
		<div class="controls">
			<button class="btn primary" disabled={!live?.queue.length} onclick={() => room?.send({ type: 'next' })}>{m.admin_start_next()}</button>
		</div>
	{/if}
</section>

<style>
	.now {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 1rem;
	}
	.np {
		flex: 1 1 200px;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.np strong {
		font-family: var(--font-display);
		font-size: 1.5rem;
	}
	.sub {
		color: var(--muted);
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.controls .btn {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
	.endrow {
		flex-basis: 100%;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
