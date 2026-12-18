<script lang="ts">
	// YouTube's own player in place of a song page's art (approved mockup
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-full-song). YouTube's rules for it
	// (src/lib/core/songs/full-song.ts): at least 200 by 200 px, nothing drawn over it, its own
	// controls, and no playing on in the background, so it pauses when Songbird is hidden. Only one
	// thing plays at a time: it stops a preview when it opens and closes when a preview starts.
	import { fullSongs } from '#lib/client/full-song.svelte.ts';
	import { preview } from '#lib/client/preview.svelte.ts';
	import { LISTEN_PLAYER_MESSAGE, PAUSE_PLAYER_MESSAGE, playerError, playerStopped, playerTime, youtubePlayerAddress } from '#lib/core/songs/full-song.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { untrack } from 'svelte';

	let { song, video }: { song: Song; video: string } = $props();

	let frame = $state<HTMLIFrameElement | null>(null);
	const address = $derived(youtubePlayerAddress(video, location.origin));

	$effect(() => {
		untrack(() => preview.stop());
	});

	// A preview started elsewhere on the page: back to the art.
	$effect(() => {
		if (preview.playing) untrack(() => fullSongs.closeIf(song.id));
	});

	// The page going away closes the player, so it does not come back open on the next visit.
	$effect(() => {
		const id = song.id;
		return () => fullSongs.closeIf(id);
	});

	// The player tells the page its time, so the lyrics can follow it (SongLyrics), and when it
	// can't play the video, so the page goes back to the art instead of "Video unavailable".
	function listen() {
		frame?.contentWindow?.postMessage(LISTEN_PLAYER_MESSAGE, 'https://www.youtube.com');
	}

	function heard(event: MessageEvent) {
		if (event.origin !== 'https://www.youtube.com' || event.source !== frame?.contentWindow) return;
		if (playerError(event.data) !== null) return fullSongs.refused(song);
		const time = playerTime(event.data);
		if (time !== null && fullSongs.open === song.id) fullSongs.time = time;
		const stopped = playerStopped(event.data);
		if (stopped !== null && fullSongs.open === song.id) fullSongs.stopped = stopped;
	}

	function pauseWhenHidden() {
		if (document.visibilityState === 'hidden') frame?.contentWindow?.postMessage(PAUSE_PLAYER_MESSAGE, 'https://www.youtube.com');
	}
</script>

<svelte:document onvisibilitychange={pauseWhenHidden} />
<svelte:window onmessage={heard} />

<iframe
	bind:this={frame}
	class="player"
	src={address}
	title={m.full_song_player_title({ title: song.title })}
	allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
	allowfullscreen
	referrerpolicy="strict-origin-when-cross-origin"
	onload={listen}
></iframe>

<style>
	/* 16:9, and never under YouTube's 200 px. */
	.player {
		flex: none;
		width: 480px;
		max-width: 100%;
		min-height: 200px;
		aspect-ratio: 16 / 9;
		border: none;
		border-radius: 12px;
		background: var(--surface-3);
	}
	@media (max-width: 640px) {
		.player {
			width: 100%;
		}
	}
</style>
