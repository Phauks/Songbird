<script lang="ts">
	// The host's Now singing card as a music player (approved "Next song and player controls"
	// mockup, 2026-12-04, https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu#page-next-song): the
	// song timeline with its sung parts (SongTimeline.svelte), back and forward 15 s, play and
	// pause, next singer, Skip intro or Skip break while there is one (trim.ts), the rest in a
	// "..." menu. It leads Mixer in one short row where there is room, so every song control fits
	// one laptop screen (approved Mixer mockup, Trevor 2026-12-06); the lyrics are beside it
	// (NowLyrics.svelte). During the countdown before a song it is the same card saying Up next, with
	// Wait and Start now in place of the player's buttons and the countdown in place of the timeline.
	// What they stand in for stays laid out but hidden (`held`), so the card is exactly as large as
	// the player it turns into and nothing under it moves (Trevor, 2027-01-02: the song controls box
	// and the countdown box "should be the same size"). With nothing on stage, Start next song.
	// Since the approved Mixer mockup of 2026-12-10 (https://claude.ai/artifact/HGto3rErAPFHJ9WyyR2xe4):
	// the song's art shows at every width, the singers are a chip that opens Singers, the first
	// button restarts the song, and End is a button at the end of the timeline (EndControl.svelte).
	// The "..." menu keeps what such a menu usually holds (Trevor, 2026-12-10: "save to playlist
	// should not be outside the ..."), and there is no End now: the next button ends the song.
	import type { RoomState } from '#lib/core/room/queue.ts';
	import Fill from '#lib/ui/kit/Fill.svelte';
	import { planEnd, skipOffer } from '#lib/core/playback/trim.ts';
	import { timelineParts } from '#lib/core/playback/timeline.ts';
	import { songEndSeconds } from '#lib/core/prep/prep.ts';
	import { singerNames } from '#lib/client/words.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { SongMapFetch } from '#lib/client/song-map.svelte.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { recordingChange } from '#lib/client/recording.svelte.ts';
	import { lyricsDetailsOpen } from '#lib/client/lyrics-details.svelte.ts';
	import { FastForward, FileMusic, ListPlus, MicVocal, Pause, Play, RotateCcw, RotateCw, ScrollText, SkipBack, SkipForward } from '#lib/ui/icons.ts';
	import EndControl from '#lib/ui/EndControl.svelte';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import PrepStatus from '#lib/ui/PrepStatus.svelte';
	import SongArt from '#lib/ui/SongArt.svelte';
	import SongPageItems from '#lib/ui/SongPageItems.svelte';
	import SongTimeline from '#lib/ui/SongTimeline.svelte';
	import LikeButton from '#lib/ui/LikeButton.svelte';
	import { hostActions } from '#lib/client/song-actions.ts';
	import { playlistSave } from '#lib/client/playlists.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { SEEK_STEP_SECONDS } from '#lib/core/playback/timeline.ts';

	let { room, live, hostKey }: { room: RoomConnection | null; live: RoomState | null; hostKey: string } = $props();

	const SEEK_STEP = SEEK_STEP_SECONDS;
	/** Like and Save to playlist, as on every song row (Trevor, 2026-12-06: "should be able to like and add to playlist from mixer"). */
	const actions = hostActions(() => room);
	const entry = $derived(live?.nowPlaying ?? null);
	const paused = $derived(!!live?.playback && live.playback.pausedAt !== null);
	const time = $derived(room?.songTime ?? 0);
	/** Seconds until the song starts, while the stage counts down to it. */
	const countdown = $derived(entry && time < 0 ? -time / (live?.playback?.rate ?? 1) : 0);
	const counting = $derived(countdown > 0);
	const prep = $derived(entry ? room?.prep[entry.song.id] : undefined);
	const duration = $derived(entry ? songEndSeconds(entry, prep) : 0);
	/** Song seconds where the host's early ending is set (room.ts endEarly), or null. */
	const endsAt = $derived(live?.playback?.endsEarly && live.playback.plan ? planEnd(live.playback.plan) : null);

	const songMap = new SongMapFetch();
	$effect(() => songMap.follow(entry?.song.id, prep?.step, prep?.source?.ref));
	const parts = $derived(timelineParts(songMap.map, duration));
	/** Skip intro or Skip break. During the countdown it is the intro's, whose button only holds its place. */
	const offer = $derived(live && songMap.map && !paused ? skipOffer(songMap.map, live.trim, time) : null);

	/** The longest countdown seen for this song, so the Up next bar fills from empty. */
	let countFrom = $state({ id: '', seconds: 0 });
	$effect(() => {
		if (entry && countdown > 0 && (countFrom.id !== entry.id || countdown > countFrom.seconds)) countFrom = { id: entry.id, seconds: countdown };
	});
	const countDone = $derived(countFrom.seconds > 0 ? Math.min(1, 1 - countdown / countFrom.seconds) : 0);
</script>

{#if entry}
	<section class="card player" aria-label={counting ? m.next_title() : m.player_now_singing()}>
		<!-- The singers, as a chip that opens Singers: beside the artist where there is room, on the End button's row on a narrow screen. -->
		{#snippet who(place: 'beside' | 'row')}
			<button class="who {place}" title={entry.singer ? m.queue_change_singers() : m.queue_pick_singer()} onclick={() => void hostPlace.reveal('whoSings')}>
				<span class="chip-face"><MicVocal size={14} aria-hidden="true" /><span class="names" dir="auto">{entry.singer ? singerNames(entry) : m.queue_pick_singer()}</span></span>
			</button>
		{/snippet}
		<div class="controls">
			<div class="song">
				<SongArt song={entry.song} size={56} radius={12} />
				<div class="text">
					<span class="eyebrow">{counting ? m.next_title() : paused ? m.player_paused() : m.player_now_singing()}</span>
					<strong dir="auto">{entry.song.title}</strong>
					<span class="sub"><span class="artist" dir="auto">{entry.song.artist}</span>{@render who('beside')}</span>
					<!-- Only while the rest of the song is still on its way, or a part of it went wrong: a song
					     that is fully ready says nothing, so the player stays short. -->
					{#if prep && prep.step !== 'waiting' && (prep.step !== 'ready' || prep.warnings?.length)}
						<PrepStatus {prep} {hostKey} title={entry.song.title} problems={room?.problems ?? []} now={room?.now} />
					{/if}
				</div>
				<LikeButton title={entry.song.title} liked={actions.liked(entry.song)} onclick={() => actions.like(entry.song, !actions.liked(entry.song))} />
				<Menu label={m.player_more()}>
					{#snippet children(pick)}
						<button role="menuitem" onclick={() => pick(() => playlistSave.open(entry.song))}><ListPlus size={18} aria-hidden="true" />{m.song_save_playlist()}</button>
						<button role="menuitem" onclick={() => pick(() => recordingChange.open(entry.song))}><FileMusic size={18} aria-hidden="true" />{m.recording_change()}</button>
						<button role="menuitem" onclick={() => pick(() => lyricsDetailsOpen.open(entry.song))}><ScrollText size={18} aria-hidden="true" />{m.lyrics_details_open()}</button>
						<hr />
						<SongPageItems song={entry.song} {pick} />
					{/snippet}
				</Menu>
			</div>
			<div class="line">
				<div class="timeline swap">
					<div class:held={counting}><SongTimeline {parts} {duration} position={time} endAt={endsAt} onseek={(to) => room?.send({ type: 'seek', to })} inline /></div>
					{#if counting}<div class="count" aria-hidden="true"><div class="bar"><Fill share={countDone} seconds={0.3} /></div></div>{/if}
				</div>
				<div class="ender">
					{@render who('row')}
					<div class="swap">
						<div class:held={counting}><EndControl {room} {endsAt} /></div>
						{#if counting}<span class="starts" aria-live="polite">{m.next_starts_in({ seconds: Math.ceil(countdown) })}</span>{/if}
					</div>
				</div>
			</div>
			<div class="transport swap">
				{#if counting}
					<div class="actions">
						<button class="btn" onclick={() => room?.send({ type: 'waitNext' })}>{m.next_wait()}</button>
						<button class="btn primary" onclick={() => room?.send({ type: 'restart' })}>{m.next_start_now()}</button>
					</div>
				{/if}
				<div class="buttons" class:held={counting}>
					<!-- The song from its start again (Trevor, 2026-12-06: "add back to beginning of song button"); since the 2026-12-10 mockup it is the only restart, so it starts the song over as Restart in the menu did. -->
					<button class="btn ghost round" aria-label={m.player_restart()} title={m.player_restart()} onclick={() => room?.send({ type: 'restart' })}>
						<SkipBack size={26} aria-hidden="true" />
					</button>
					<button class="btn ghost round" aria-label={m.player_back()} onclick={() => room?.send({ type: 'seek', by: -SEEK_STEP })}>
						<RotateCcw size={32} strokeWidth={1.6} aria-hidden="true" /><small aria-hidden="true">{SEEK_STEP}</small>
					</button>
					<button class="btn primary play" aria-label={paused ? m.player_play() : m.player_pause()} onclick={() => room?.playOrPause(paused ? 'resume' : 'pause')}>
						{#if paused}<Play size={28} aria-hidden="true" />{:else}<Pause size={28} aria-hidden="true" />{/if}
					</button>
					<button class="btn ghost round" aria-label={m.player_forward()} onclick={() => room?.send({ type: 'seek', by: SEEK_STEP })}>
						<RotateCw size={32} strokeWidth={1.6} aria-hidden="true" /><small aria-hidden="true">{SEEK_STEP}</small>
					</button>
					<button class="btn ghost round" aria-label={live?.queue.length ? m.admin_next_singer() : m.admin_end_song()} title={live?.queue.length ? m.admin_next_singer() : m.admin_end_song()} onclick={() => room?.send({ type: 'next' })}>
						<SkipForward size={28} aria-hidden="true" />
					</button>
				</div>
			</div>
			{#if offer}
				<button class="btn skip" class:held={counting} onclick={() => room?.send({ type: 'skip' })}>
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
	.idle {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 1rem;
	}
	/* The countdown's parts lie over the player's own, which keep their room. */
	.swap {
		display: grid;
		align-items: center;
	}
	.swap > * {
		grid-area: 1 / 1;
		min-width: 0;
	}
	.held {
		visibility: hidden;
	}
	.actions {
		display: flex;
		justify-content: center;
		gap: 0.5rem;
	}
	/* Where Skip intro will show, the lowest part of the countdown moves down half that button's
	   height, so the room kept for it is not all at the bottom. */
	.controls:has(.skip.held) .actions {
		translate: 0 calc(var(--tap) / 2);
	}
	.starts {
		justify-self: end;
		font-weight: 700;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}
	.bar {
		height: 6px;
		border-radius: 3px;
		background: var(--border);
		overflow: hidden;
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
		grid-template-areas: 'song' 'line' 'transport' 'skip';
		gap: 0.75rem;
	}
	/* The timeline with the End button: on a narrow screen the singers and End share a row over the timeline. */
	.line {
		grid-area: line;
		min-width: 0;
		display: flex;
		flex-direction: column-reverse;
		gap: 0.5rem;
	}
	.ender {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		min-width: 0;
	}
	.sub {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
	}
	.artist {
		min-width: 0;
	}
	/* A chip to look at, a full tap target to touch. */
	.who {
		flex: none;
		max-width: 100%;
		min-height: var(--tap);
		margin-block: -0.6rem;
		display: inline-flex;
		align-items: center;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--text);
		font: inherit;
		cursor: pointer;
	}
	.chip-face {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		max-width: 100%;
		min-height: 1.7rem;
		padding: 0 0.65rem 0 0.5rem;
		border-radius: var(--radius-pill);
		background: var(--btn-fill);
		font-size: var(--text-small);
		font-weight: 700;
	}
	.chip-face :global(svg) {
		flex: none;
		color: var(--pink);
	}
	.names {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.who:hover .chip-face {
		background: var(--btn-fill-hover);
	}
	.who:focus-visible {
		outline: none;
	}
	.who:focus-visible .chip-face {
		outline: 3px solid var(--pink);
		outline-offset: 2px;
	}
	.who.beside {
		display: none;
	}
	.who.row {
		margin-block: 0;
		min-width: 0;
		flex: 0 1 auto;
	}
	.song {
		grid-area: song;
	}
	.timeline {
		flex: 1 1 auto;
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
	/* One line, so Up next, Now singing and Paused are all one height. */
	.song .eyebrow {
		white-space: nowrap;
	}
	.buttons {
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
			grid-template-areas: 'song transport' 'line line' 'skip skip';
			gap: 0.6rem 1.25rem;
		}
		.line {
			flex-direction: row;
			align-items: center;
			gap: 0.75rem;
		}
		.who.beside {
			display: inline-flex;
			flex: 0 1 auto;
			min-width: 3rem;
		}
		.who.row {
			display: none;
		}
		/* The artist gives room first, so a short singer name stays whole. */
		.artist {
			flex: 0 1000 auto;
			min-width: 3.5rem;
		}
		.buttons {
			gap: 0.4rem;
		}
		.actions {
			justify-content: end;
		}
		.controls:has(.skip.held) .actions {
			translate: none;
		}
		.controls:has(.skip.held) :is(.count, .starts) {
			translate: 0 calc(var(--tap) / 2);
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
	/* Not enough room beside the artist for the singers: they join the End button, and the song's
	   parts sit closer, so the title and the artist stay readable on a small laptop. */
	@container (min-width: 34rem) and (max-width: 46rem) {
		.song {
			gap: 0.6rem;
		}
		.text {
			margin-inline-end: -0.4rem;
		}
		.who.beside {
			display: none;
		}
		.who.row {
			display: inline-flex;
			max-width: 9rem;
		}
	}
	/* Beside the buttons, the song keeps to one line each, so the player stays short. */
	@container (min-width: 34rem) {
		.text strong,
		.artist {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
	}
</style>
