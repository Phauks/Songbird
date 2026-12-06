<script lang="ts">
	// The host's Now singing card as a music player (approved "Next song and player controls"
	// mockup, 2026-12-04, https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu#page-next-song): the
	// song timeline with its sung parts (SongTimeline.svelte), back and forward 15 s, play and
	// pause, next singer, Skip intro or Skip break while there is one (trim.ts), the rest in a
	// "..." menu. It leads Mixer in one short row where there is room, so every song control fits
	// one laptop screen (approved Mixer mockup, Trevor 2026-12-06); the lyrics are beside it
	// (NowLyrics.svelte). During the countdown before a song it is the Up next card, with Wait and
	// Start now. With nothing on stage, Start next song.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { skipOffer } from '#lib/core/playback/trim.ts';
	import { timelineParts } from '#lib/core/playback/timeline.ts';
	import { songEndSeconds } from '#lib/core/prep/prep.ts';
	import { singerNames } from '#lib/client/words.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { recordingChange } from '#lib/client/recording.svelte.ts';
	import { lyricsDetailsOpen } from '#lib/client/lyrics-details.svelte.ts';
	import { FastForward, FileMusic, ListPlus, MicVocal, Pause, Play, RotateCcw, RotateCw, ScrollText, SkipBack, SkipForward, Square, VolumeX } from '#lib/ui/icons.ts';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import PrepStatus from '#lib/ui/PrepStatus.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import SongPageItems from '#lib/ui/SongPageItems.svelte';
	import SongTimeline from '#lib/ui/SongTimeline.svelte';
	import LikeButton from '#lib/ui/LikeButton.svelte';
	import { hostActions } from '#lib/client/song-actions.ts';
	import { playlistSave } from '#lib/client/playlists.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live, hostKey }: { room: RoomConnection | null; live: RoomState | null; hostKey: string } = $props();

	const SEEK_STEP = 15;
	/** Like and Save to playlist, as on every song row (Trevor, 2026-12-06: "should be able to like and add to playlist from mixer"). */
	const actions = hostActions(() => room);
	const entry = $derived(live?.nowPlaying ?? null);
	const paused = $derived(!!live?.playback && live.playback.pausedAt !== null);
	const time = $derived(room?.songTime ?? 0);
	/** Seconds until the song starts, while the stage counts down to it. */
	const countdown = $derived(entry && time < 0 ? -time / (live?.playback?.rate ?? 1) : 0);
	const prep = $derived(entry ? room?.prep[entry.song.id] : undefined);
	const duration = $derived(entry ? songEndSeconds(entry, prep) : 0);

	const songMap = new SongMapFetch();
	$effect(() => songMap.follow(entry?.song.id));
	const parts = $derived(timelineParts(songMap.map, duration));
	const offer = $derived(live && songMap.map && !paused && countdown === 0 ? skipOffer(songMap.map, live.trim, time) : null);

	/** The longest countdown seen for this song, so the Up next bar fills from empty. */
	let countFrom = $state({ id: '', seconds: 0 });
	$effect(() => {
		if (entry && countdown > 0 && (countFrom.id !== entry.id || countdown > countFrom.seconds)) countFrom = { id: entry.id, seconds: countdown };
	});
	const countDone = $derived(countFrom.seconds > 0 ? Math.min(1, 1 - countdown / countFrom.seconds) : 0);
</script>

{#if entry && countdown > 0}
	<section class="card upnext" aria-live="polite">
		<div class="text">
			<span class="eyebrow">{m.next_starts_in({ seconds: Math.ceil(countdown) })}</span>
			<strong dir="auto">{entry.song.title}</strong>
			<span class="sub" dir="auto">{m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}</span>
			<div class="bar" aria-hidden="true"><span style:width="{countDone * 100}%"></span></div>
		</div>
		<div class="actions">
			<button class="btn" onclick={() => room?.send({ type: 'waitNext' })}>{m.next_wait()}</button>
			<button class="btn primary" onclick={() => room?.send({ type: 'restart' })}>{m.next_start_now()}</button>
		</div>
	</section>
{:else if entry}
	<section class="card player" aria-label={m.player_now_singing()}>
		<div class="controls">
			<div class="song">
				<SongArt song={entry.song} size={64} radius={12} />
				<div class="text">
					<span class="eyebrow">{paused ? m.player_paused() : m.player_now_singing()}</span>
					<strong dir="auto">{entry.song.title}</strong>
					<span class="sub" dir="auto">{m.admin_song_line({ artist: entry.song.artist, singers: singerNames(entry) })}</span>
					<!-- Only while the rest of the song is still on its way, or a part of it went wrong: a song
					     that is fully ready says nothing, so the player stays short. -->
					{#if prep && prep.step !== 'waiting' && (prep.step !== 'ready' || prep.warnings?.length)}
						<PrepStatus {prep} {hostKey} title={entry.song.title} problems={room?.problems ?? []} now={room?.now} />
					{/if}
				</div>
				<LikeButton title={entry.song.title} liked={actions.liked(entry.song)} onclick={() => actions.like(entry.song, !actions.liked(entry.song))} />
				<Menu label={m.player_more()}>
					{#snippet children(pick)}
						<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'restart' }))}><RotateCcw size={18} aria-hidden="true" />{m.player_restart()}</button>
						<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'endEarly', mode: 'after-line' }))}><Square size={18} aria-hidden="true" />{m.admin_end_after_line()}</button>
						<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'endEarly', mode: 'now' }))}><VolumeX size={18} aria-hidden="true" />{m.admin_fade_now()}</button>
						<button role="menuitem" onclick={() => pick(() => void hostPlace.reveal('whoSings'))}><MicVocal size={18} aria-hidden="true" />{entry.singer ? m.queue_change_singers() : m.queue_pick_singer()}</button>
						<button role="menuitem" onclick={() => pick(() => playlistSave.open(entry.song))}><ListPlus size={18} aria-hidden="true" />{m.song_save_playlist()}</button>
						<button role="menuitem" onclick={() => pick(() => recordingChange.open(entry.song))}><FileMusic size={18} aria-hidden="true" />{m.recording_change()}</button>
						<button role="menuitem" onclick={() => pick(() => lyricsDetailsOpen.open(entry.song))}><ScrollText size={18} aria-hidden="true" />{m.lyrics_details_open()}</button>
						<SongPageItems song={entry.song} {pick} />
						<hr />
						<button role="menuitem" class="danger" onclick={() => pick(() => room?.send({ type: 'stop' }))}><Square size={18} aria-hidden="true" />{m.player_end_now()}</button>
					{/snippet}
				</Menu>
			</div>
			<div class="timeline"><SongTimeline {parts} {duration} position={time} onseek={(to) => room?.send({ type: 'seek', to })} inline /></div>
			<div class="transport">
				<!-- Back to the start of the song (Trevor, 2026-12-06: "add back to beginning of song button"). -->
				<button class="btn ghost round" aria-label={m.player_to_start()} title={m.player_to_start()} onclick={() => room?.send({ type: 'seek', to: 0 })}>
					<SkipBack size={26} aria-hidden="true" />
				</button>
				<button class="btn ghost round" aria-label={m.player_back()} onclick={() => room?.send({ type: 'seek', by: -SEEK_STEP })}>
					<RotateCcw size={32} strokeWidth={1.6} aria-hidden="true" /><small aria-hidden="true">{SEEK_STEP}</small>
				</button>
				<button class="btn primary play" aria-label={paused ? m.player_play() : m.player_pause()} onclick={() => room?.send({ type: paused ? 'resume' : 'pause' })}>
					{#if paused}<Play size={28} aria-hidden="true" />{:else}<Pause size={28} aria-hidden="true" />{/if}
				</button>
				<button class="btn ghost round" aria-label={m.player_forward()} onclick={() => room?.send({ type: 'seek', by: SEEK_STEP })}>
					<RotateCw size={32} strokeWidth={1.6} aria-hidden="true" /><small aria-hidden="true">{SEEK_STEP}</small>
				</button>
				<button class="btn ghost round" aria-label={live?.queue.length ? m.admin_next_singer() : m.admin_end_song()} title={live?.queue.length ? m.admin_next_singer() : m.admin_end_song()} onclick={() => room?.send({ type: 'next' })}>
					<SkipForward size={28} aria-hidden="true" />
				</button>
			</div>
			{#if offer}
				<button class="btn skip" onclick={() => room?.send({ type: 'skip' })}>
					{#if offer.kind === 'break'}<FastForward size={18} aria-hidden="true" />{:else}<SkipForward size={18} aria-hidden="true" />{/if}
					{(offer.kind === 'break' ? m.admin_skip_break_seconds : m.admin_skip_intro_seconds)({ seconds: Math.round(offer.seconds) })}
				</button>
			{/if}
		</div>
	</section>
{:else}
	<section class="card idle">
		<div class="text">
			<span class="eyebrow">{m.admin_nobody_singing()}</span>
			<strong dir="auto">{live?.queue.length ? m.admin_up_next({ singer: live.queue[0].singer }) : m.admin_queue_empty()}</strong>
			<span class="sub">{live?.queue.length ? m.admin_start_when_ready() : m.admin_guests_add()}</span>
		</div>
		{#if live?.queue.length}
			<button class="btn primary play-next" onclick={() => room?.send({ type: 'next' })}>
				<Play size={18} aria-hidden="true" /><span dir="auto">{m.admin_play_song({ title: live.queue[0].song.title })}</span>
			</button>
		{/if}
	</section>
{/if}

<style>
	.play-next {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		max-width: 100%;
	}
	.play-next span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.text {
		flex: 1 1 12rem;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.text strong {
		font-family: var(--font-display);
		font-size: 1.35rem;
		line-height: 1.15;
		overflow-wrap: anywhere;
	}
	.sub {
		color: var(--muted);
	}
	.upnext,
	.idle {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 1rem;
	}
	.actions {
		display: flex;
		gap: 0.5rem;
	}
	.bar {
		height: 6px;
		max-width: 26rem;
		margin-top: 0.5rem;
		border-radius: 3px;
		background: var(--border);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		background: var(--accent);
		transition: width 0.3s linear;
	}
	/* One column on narrow screens; where there is room, the song and the buttons share a row with
	   the timeline under them, so the mixer starts higher (approved Mixer mockup, 2026-12-06). */
	.player {
		container-type: inline-size;
	}
	.controls {
		min-width: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		grid-template-areas: 'song' 'timeline' 'transport' 'skip';
		gap: 0.75rem;
	}
	.song {
		grid-area: song;
	}
	.timeline {
		grid-area: timeline;
		min-width: 0;
	}
	.transport {
		grid-area: transport;
	}
	.skip {
		grid-area: skip;
	}
	.song {
		display: flex;
		align-items: center;
		gap: 1rem;
		min-width: 0;
	}
	.transport {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 1rem;
	}
	.round {
		position: relative;
		width: 52px;
		height: 52px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		padding: 0;
	}
	.round small {
		position: absolute;
		font-size: 0.65rem;
		font-weight: 700;
	}
	.play {
		width: 68px;
		height: 68px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		padding: 0;
	}
	.skip {
		align-self: center;
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		border-radius: var(--radius-pill);
		justify-self: center;
	}
	@container (min-width: 34rem) {
		.controls {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas: 'song transport' 'timeline timeline' 'skip skip';
			gap: 0.6rem 1.25rem;
		}
		.transport {
			gap: 0.6rem;
		}
		.round {
			width: 46px;
			height: 46px;
		}
		.play {
			width: 56px;
			height: 56px;
		}
	}
	/* Beside the buttons, the song keeps to one line each, so the player stays short. */
	@container (min-width: 34rem) {
		.text strong,
		.text .sub {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
	}
	/* Beside the buttons on a small laptop, the title gets the art's room. */
	@container (min-width: 34rem) and (max-width: 44rem) {
		.song > :global(:first-child) {
			display: none;
		}
	}
</style>
