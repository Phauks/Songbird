<script lang="ts">
	// The song on stage in the host's top bar, beside the song search (Trevor, 2026-12-05: "why not
	// in the header, next to the search bar?"): art, title, singers and time, pause or play and next
	// singer, with a thin line for how far the song is. Tap the song to open the full player on Room.
	// Hidden while the full player (NowPlayingPanel.svelte) is on screen, so there is one at a time.
	// With nothing on stage it shows the queue's next song with Play, on every place, ready or not
	// (Trevor, 2026-12-05: "If there is ever a ready song, it should appear there"; rule in
	// src/lib/core/host/top-bar-song.ts).
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { singerNames } from '#lib/client/words.ts';
	import { formatDuration, type RoomConnection } from '#lib/client/room.svelte.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { browsing } from '#lib/client/browse.svelte.ts';
	import { Pause, Play, SkipForward } from '#lib/ui/icons.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { topBarSong } from '#lib/core/host/top-bar-song.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const top = $derived(topBarSong(live, room?.prep ?? {}));
	const entry = $derived(top?.entry ?? null);
	const waiting = $derived(top?.kind === 'next');
	const BADGES = { waiting: m.prep_badge_waiting, working: m.prep_badge_working, ready: m.prep_badge_ready, failed: m.prep_badge_failed };
	const paused = $derived(!!live?.playback && live.playback.pausedAt !== null);
	const time = $derived(room?.songTime ?? 0);
	const length = $derived(room?.playLength ?? entry?.song.duration ?? 0);
	const countdown = $derived(entry && time < 0 ? Math.ceil(-time / (live?.playback?.rate ?? 1)) : 0);
	const done = $derived(length > 0 ? Math.min(1, Math.max(0, (room?.elapsed ?? 0) / length)) : 0);

	/** The full player card is on screen: Room is open, no song page covers it, and at least half of it is in view. */
	let playerInView = $state(false);
	$effect(() => {
		// Read so this runs again once the song (and with it the Room cards) is there.
		void entry?.id;
		void hostPlace.current;
		const card = document.querySelector('[data-card="nowPlaying"]');
		if (!card) return;
		const watch = new IntersectionObserver(([seen]) => (playerInView = seen.intersectionRatio >= 0.5), {
			rootMargin: '-90px 0px 0px 0px',
			threshold: [0, 0.5, 1]
		});
		watch.observe(card);
		return () => watch.disconnect();
	});
	const shown = $derived(!!entry && (waiting || !(hostPlace.current === 'mixer' && !browsing.current && playerInView)));
</script>

{#if entry && shown}
	<div class="mini" role="group" aria-label={waiting ? m.mini_next_label() : m.sound_now_playing()}>
		<button class="song" onclick={() => void hostPlace.reveal('nowPlaying')} aria-label={m.mini_open_player({ title: entry.song.title })}>
			<SongArt song={entry.song} size={40} radius={8} />
			<span class="text">
				<strong dir="auto">{entry.song.title}</strong>
				<span class="sub" dir="auto">
					{#if top?.kind === 'next'}
						{m.mini_next_line({ status: BADGES[top.badge](), singers: singerNames(entry) })}
					{:else if countdown}
						{m.mini_starts_in({ seconds: countdown })}
					{:else}
						{m.mini_line({ singers: singerNames(entry), elapsed: formatDuration(room?.elapsed ?? 0), length: formatDuration(length) })}
					{/if}
				</span>
			</span>
		</button>
		{#if waiting}
			<button class="round play" aria-label={m.admin_play_song({ title: entry.song.title })} onclick={() => room?.send({ type: 'next' })}>
				<Play size={20} aria-hidden="true" />
			</button>
		{:else}
			<button class="round play" aria-label={paused ? m.admin_resume() : m.admin_pause()} onclick={() => room?.playOrPause(paused ? 'resume' : 'pause')}>
				{#if paused}<Play size={20} aria-hidden="true" />{:else}<Pause size={20} aria-hidden="true" />{/if}
			</button>
			<button class="round next" aria-label={live?.queue.length ? m.admin_next_singer() : m.admin_end_song()} onclick={() => room?.send({ type: 'next' })}>
				<SkipForward size={20} aria-hidden="true" />
			</button>
			<span class="line" aria-hidden="true"><span style:width="{done * 100}%"></span></span>
		{/if}
	</div>
{/if}

<style>
	.mini {
		position: relative;
		display: flex;
		align-items: center;
		gap: 6px;
		width: 20rem;
		max-width: 100%;
		height: 52px;
		box-sizing: border-box;
		padding: 0 6px 0 5px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius);
		background: var(--surface);
		overflow: hidden;
	}
	.song {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 10px;
		height: 100%;
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.text {
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.text strong {
		font-family: var(--font-display);
		font-size: 0.95rem;
		line-height: 1.2;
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
		border: 0;
		background: transparent;
		color: var(--text);
		display: grid;
		place-items: center;
		cursor: pointer;
	}
	.round:hover {
		background: var(--surface-2);
	}
	.round.play {
		background: var(--accent);
		color: var(--accent-ink);
	}
	.line {
		position: absolute;
		inset-inline: 0;
		bottom: 0;
		height: 3px;
		background: var(--border);
	}
	.line span {
		display: block;
		height: 100%;
		background: var(--accent);
	}
	/* Little room (a narrow screen): the art and pause only, so the search keeps its room. */
	@container topbar (max-width: 960px) {
		.mini {
			width: auto;
		}
		.text {
			display: none;
		}
		.song {
			flex: none;
			min-width: var(--tap);
			justify-content: center;
		}
		.next {
			display: none;
		}
	}
</style>
