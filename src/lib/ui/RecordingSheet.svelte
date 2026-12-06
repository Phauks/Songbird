<script lang="ts">
	// Change recording (approved mockups, Trevor 2026-12-05, "Build it, keep the pick per song" and
	// "Build it as shown" for the video viewer: https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-recording).
	// Opens from the "..." menu of a queue row, of the song on stage, and of any song in search and
	// on song, artist and album pages (Trevor, 2026-12-05: "i don't see the option ... from a song
	// page"). The upload a song was prepared from (or the host's saved pick) and the other uploads
	// the search found that passed the checks, in one list, with grey rows while the song's search
	// has not run yet; tapping one, or pasting a YouTube link, shows it in YouTube's own player
	// in the sheet, so the host can watch it before choosing. One Use button under the player
	// prepares the song again from the video it shows and closes the sheet; the queue row shows the
	// progress as usual. The player follows YouTube's rules (src/lib/core/songs/full-song.ts): at
	// least 200 by 200 px, nothing over it, kept in view while the list scrolls on narrow screens,
	// it waits for play to be pressed, and it pauses when Songbird is hidden. Rules:
	// src/lib/core/prep/recording.ts.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { recordingChange } from '#lib/client/recording.svelte.ts';
	import { preview } from '#lib/client/preview.svelte.ts';
	import { parseRecordingChoices, RECORDING_CHOICES_PATH, RECORDING_PATH, recordingFromSource, type Recording } from '#lib/core/prep/recording.ts';
	import { PAUSE_PLAYER_MESSAGE, youtubeIdFromUrl, youtubePlayerAddress } from '#lib/core/songs/full-song.ts';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { Check } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { untrack } from 'svelte';

	let { room, hostKey }: { room: RoomConnection | null; hostKey: string } = $props();

	const song = $derived(recordingChange.song);
	const prep = $derived(song ? room?.prep[song.id] : undefined);
	let others = $state<Recording[]>([]);
	/** The room's answer for the upload in use: the host's saved pick for a song not prepared here. */
	let saved = $state<Recording | null>(null);
	let loaded = $state(false);
	/** False when the room could not search YouTube: the search runs on the rented GPU. */
	let searched = $state(true);
	const inUse = $derived(recordingFromSource(prep?.source, prep?.seconds) ?? saved);
	/** The song's search has not run yet: its uploads come once it has (Trevor, 2026-12-05). */
	const finding = $derived(!!prep && !prep.source && (prep.step === 'waiting' || prep.step === 'finding'));
	let link = $state('');
	let missing = $state(false);
	let sending = $state(false);
	/** The video the player shows: a row's or a pasted link's. */
	let watching = $state<string | null>(null);
	let frame = $state<HTMLIFrameElement | null>(null);

	const linked = $derived(youtubeIdFromUrl(link.trim()));
	const uploads = $derived([...(inUse ? [inUse] : []), ...others.filter((upload) => upload.ref !== inUse?.ref)]);
	/** Until a row is tapped, the best other upload, else the one in use. */
	const shown = $derived(watching ?? others[0]?.ref ?? inUse?.ref ?? null);
	const shownUpload = $derived(uploads.find((upload) => upload.ref === shown) ?? null);

	$effect(() => {
		const id = song?.id;
		untrack(() => {
			others = [];
			saved = null;
			loaded = false;
			searched = true;
			watching = null;
			// One thing plays at a time: a song preview stops when the sheet opens.
			if (id) preview.stop();
		});
	});

	// Asked again when the song's search has run or its upload changed, so the list fills in.
	$effect(() => {
		const asking = song;
		// Read so the answer is asked for again when they change.
		void prep?.source?.ref;
		void finding;
		if (!asking) return;
		const asked = new AbortController();
		fetch(RECORDING_CHOICES_PATH, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
			body: JSON.stringify({ song: asking }),
			signal: asked.signal
		})
			.then((response) => (response.ok ? response.json() : null))
			.then((value) => {
				const choices = parseRecordingChoices(value);
				others = choices.others;
				saved = choices.inUse;
				searched = choices.searched;
				loaded = true;
			})
			.catch(() => undefined);
		return () => asked.abort();
	});

	// A pasted link shows in the player at once.
	$effect(() => {
		if (linked) watching = linked;
	});

	function close() {
		link = '';
		missing = false;
		recordingChange.close();
	}

	function pauseWhenHidden() {
		if (document.visibilityState === 'hidden') frame?.contentWindow?.postMessage(PAUSE_PLAYER_MESSAGE, 'https://www.youtube.com');
	}

	async function use() {
		if (!song || !shown || sending || shown === inUse?.ref) return;
		sending = true;
		missing = false;
		try {
			const response = await fetch(RECORDING_PATH, {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: JSON.stringify({ songId: song.id, video: shown, song })
			});
			if (response.status === 404) missing = true;
			else close();
		} catch {
			// The room could not be reached; the sheet stays open to try again.
		} finally {
			sending = false;
		}
	}

	function uploadLine(channel: string, seconds: number | null): string {
		const length = seconds ? formatDuration(seconds) : '';
		if (channel && length) return m.recording_upload_line({ channel, length });
		return channel || length;
	}
</script>

<svelte:document onvisibilitychange={pauseWhenHidden} />

{#if song}
	<Sheet title={m.recording_title()} size="large" onclose={close}>
		<p class="song" dir="auto">{m.recording_song_line({ title: song.title, artist: song.artist, length: formatDuration(song.duration) })}</p>
		<div class="body">
			<div class="viewer">
				{#if shown}
					{#key shown}
						<iframe
							bind:this={frame}
							class="player"
							src={youtubePlayerAddress(shown, location.origin, { autoplay: false })}
							title={m.recording_player_title({ title: shownUpload?.title ?? song.title })}
							allow="encrypted-media; picture-in-picture; fullscreen"
							allowfullscreen
							referrerpolicy="strict-origin-when-cross-origin"
						></iframe>
					{/key}
				{:else}
					<div class="player empty" aria-hidden="true"></div>
				{/if}
				<div class="choose">
					<span class="text">
						{#if shownUpload}
							<strong dir="auto">{shownUpload.title}</strong>
							<span dir="auto">{uploadLine(shownUpload.channel, shownUpload.duration)}</span>
						{/if}
					</span>
					{#if shown && shown === inUse?.ref}
						<button class="btn" disabled><Check size={18} aria-hidden="true" />{m.recording_in_use()}</button>
					{:else}
						<button class="btn primary" disabled={!shown || sending} onclick={use}>{m.recording_use()}</button>
					{/if}
				</div>
				{#if missing}<p class="missing" role="alert">{m.recording_missing()}</p>{/if}
			</div>
			<div class="side">
				<div class="list" aria-busy={finding || !loaded}>
					{#if !uploads.length && (finding || !loaded)}
						{#each [0, 1, 2] as placeholder (placeholder)}<span class="row waiting" aria-hidden="true"></span>{/each}
					{/if}
					{#each uploads as upload (upload.ref)}
						<button class="row" aria-pressed={upload.ref === shown} onclick={() => (watching = upload.ref)}>
							<img class="thumb" src="https://i.ytimg.com/vi/{upload.ref}/mqdefault.jpg" alt="" loading="lazy" />
							<span class="text">
								<strong dir="auto">{upload.title}</strong>
								<span class="line">
									<span dir="auto">{uploadLine(upload.channel, upload.duration)}</span>
									{#if upload.kind === 'official-audio'}<span class="tag">{m.recording_album()}</span>{/if}
									{#if upload.ref === inUse?.ref}<span class="in-use"><Check size={14} aria-hidden="true" />{m.recording_in_use()}</span>{/if}
								</span>
							</span>
						</button>
					{/each}
				</div>
				{#if loaded && !searched && !finding}<p class="note">{m.recording_no_search()}</p>{/if}
				<label class="paste">
					<span>{m.recording_link()}</span>
					<input
						type="url"
						inputmode="url"
						autocomplete="off"
						spellcheck="false"
						placeholder="https://youtu.be/..."
						bind:value={link}
						oninput={() => (missing = false)}
						aria-invalid={missing}
					/>
				</label>
			</div>
		</div>
	</Sheet>
{/if}

<style>
	.song {
		margin: -6px 0 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.body {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	/* The player stays in view while the list scrolls under it (YouTube: visible while it plays). */
	.viewer {
		position: sticky;
		top: -18px;
		z-index: 1;
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding-block: 4px;
		background: var(--surface);
	}
	@media (min-width: 1000px) {
		.body {
			flex-direction: row;
			align-items: flex-start;
			gap: 20px;
		}
		.viewer {
			position: static;
			width: 480px;
			flex: none;
		}
		.side {
			flex: 1;
			min-width: 0;
		}
	}
	/* 16:9, and never under YouTube's 200 px. */
	.player {
		width: 100%;
		min-height: 200px;
		aspect-ratio: 16 / 9;
		border: none;
		border-radius: 12px;
		background: var(--bg);
	}
	.choose {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.text strong {
		overflow-wrap: anywhere;
	}
	.choose .text span,
	.line {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: var(--tap);
		padding: 6px 10px 6px 6px;
		border: 2px solid transparent;
		border-radius: var(--radius);
		background: var(--bg);
		color: inherit;
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	.row[aria-pressed='true'] {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
	.row.waiting {
		height: 60px;
		background: var(--bg);
		opacity: 0.6;
	}
	.thumb {
		width: 80px;
		aspect-ratio: 16 / 9;
		flex: none;
		object-fit: cover;
		border-radius: 8px;
		background: var(--surface);
	}
	.row strong {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
	}
	.in-use {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		color: var(--good-text);
		font-weight: 700;
	}
	.tag {
		padding: 1px 8px;
		border-radius: var(--radius-pill);
		background: var(--good-bg);
		color: var(--good-text);
		font-weight: 700;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.paste {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.paste span {
		font-size: var(--text-small);
		color: var(--muted);
	}
	.paste input {
		min-height: var(--tap);
		padding: 0 0.75rem;
		border-radius: 0.75rem;
		border: 1px solid var(--border);
		background: var(--bg);
		color: var(--text);
		font: inherit;
	}
	.paste input[aria-invalid='true'] {
		border-color: var(--danger);
	}
	.missing {
		margin: 0;
		color: var(--bad-text);
		font-size: var(--text-small);
	}
</style>
