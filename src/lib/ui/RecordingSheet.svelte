<script lang="ts">
	// Change recording (approved mockup, Trevor 2026-12-05: "Build it, keep the pick per song",
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-recording): the upload a song was
	// prepared from, the other uploads the search found that passed the checks, and a box for any
	// YouTube link. Use prepares the song again from that upload and closes the sheet; the queue
	// row shows the progress as usual. Rules: src/lib/core/prep/recording.ts.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { recordingChange } from '#lib/client/recording.svelte.ts';
	import { parseRecordingChoices, RECORDING_PATH, youtubeWatchUrl, type Recording } from '#lib/core/prep/recording.ts';
	import { youtubeIdFromUrl } from '#lib/core/songs/full-song.ts';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { Check, ExternalLink } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, hostKey }: { room: RoomConnection | null; hostKey: string } = $props();

	const song = $derived(recordingChange.song);
	const prep = $derived(song ? room?.prep[song.id] : undefined);
	const inUse = $derived(prep?.source?.sourceId === 'youtube' ? prep.source : undefined);
	const inUseSeconds = $derived(prep?.seconds ?? inUse?.duration);

	let others = $state<Recording[]>([]);
	let link = $state('');
	let missing = $state(false);
	let sending = $state(false);
	const linked = $derived(youtubeIdFromUrl(link.trim()));

	$effect(() => {
		const id = song?.id;
		others = [];
		if (!id) return;
		const asked = new AbortController();
		fetch(`${RECORDING_PATH}?songId=${encodeURIComponent(id)}`, { headers: { 'x-songbird-key': hostKey }, signal: asked.signal })
			.then((response) => (response.ok ? response.json() : null))
			.then((value) => (others = parseRecordingChoices(value).others))
			.catch(() => undefined);
		return () => asked.abort();
	});

	function close() {
		link = '';
		missing = false;
		recordingChange.close();
	}

	async function use(video: string) {
		if (!song || sending) return;
		sending = true;
		missing = false;
		try {
			const response = await fetch(RECORDING_PATH, {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: JSON.stringify({ songId: song.id, video })
			});
			if (response.status === 404) missing = true;
			else close();
		} catch {
			// The room could not be reached; the sheet stays open to try again.
		} finally {
			sending = false;
		}
	}

	function uploadLine(channel: string | undefined, seconds: number | null | undefined): string {
		const length = seconds ? formatDuration(seconds) : '';
		if (channel && length) return m.recording_upload_line({ channel, length });
		return channel || length;
	}
</script>

{#if song}
	<Sheet title={m.recording_title()} size="wide" onclose={close}>
		<p class="song" dir="auto">{m.recording_song_line({ title: song.title, artist: song.artist, length: formatDuration(song.duration) })}</p>
		{#if inUse}
			<div class="row current">
				<span class="text">
					<strong dir="auto">{inUse.title}</strong>
					<span class="line">
						<span dir="auto">{uploadLine(inUse.channel, inUseSeconds)}</span>
						<span class="in-use"><Check size={14} aria-hidden="true" />{m.recording_in_use()}</span>
					</span>
				</span>
				<a class="btn ghost icon" href={youtubeWatchUrl(inUse.ref)} target="_blank" rel="noopener noreferrer" aria-label={m.recording_open({ title: inUse.title })}>
					<ExternalLink size={18} aria-hidden="true" />
				</a>
			</div>
		{/if}
		{#if others.length}
			<h2>{m.recording_others()}</h2>
			<div class="list">
				{#each others as upload (upload.ref)}
					<div class="row">
						<span class="text">
							<strong dir="auto">{upload.title}</strong>
							<span class="line">
								<span dir="auto">{uploadLine(upload.channel, upload.duration)}</span>
								{#if upload.kind === 'official-audio'}<span class="tag">{m.recording_album()}</span>{/if}
							</span>
						</span>
						<a class="btn ghost icon" href={youtubeWatchUrl(upload.ref)} target="_blank" rel="noopener noreferrer" aria-label={m.recording_open({ title: upload.title })}>
							<ExternalLink size={18} aria-hidden="true" />
						</a>
						<button class="btn" disabled={sending} aria-label={m.recording_use_label({ title: upload.title })} onclick={() => use(upload.ref)}>{m.recording_use()}</button>
					</div>
				{/each}
			</div>
		{/if}
		<form
			class="paste"
			onsubmit={(event) => {
				event.preventDefault();
				if (linked) void use(linked);
			}}
		>
			<label for="recording-link">{m.recording_link()}</label>
			<div class="field">
				<input
					id="recording-link"
					type="url"
					inputmode="url"
					autocomplete="off"
					spellcheck="false"
					placeholder="https://youtu.be/..."
					bind:value={link}
					oninput={() => (missing = false)}
					aria-invalid={missing}
					aria-describedby={missing ? 'recording-missing' : undefined}
				/>
				<button class="btn primary" type="submit" disabled={!linked || sending}>{m.recording_use()}</button>
			</div>
			{#if missing}<p id="recording-missing" class="missing" role="alert">{m.recording_missing()}</p>{/if}
		</form>
	</Sheet>
{/if}

<style>
	.song {
		margin: -6px 0 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	h2 {
		margin: 4px 0 0;
		font-size: var(--text-small);
		color: var(--muted);
		text-transform: uppercase;
		letter-spacing: 0.06em;
	}
	.list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: var(--tap);
		padding: 8px 8px 8px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}
	.row.current {
		border-color: var(--accent);
		background: var(--accent-soft);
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
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		color: var(--muted);
		font-size: var(--text-small);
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
	.paste {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.paste label {
		font-size: var(--text-small);
		color: var(--muted);
	}
	.field {
		display: flex;
		gap: 8px;
	}
	.field input {
		flex: 1;
		min-width: 0;
		min-height: var(--tap);
		padding: 0 0.75rem;
		border-radius: 0.75rem;
		border: 1px solid var(--border);
		background: var(--bg);
		color: var(--text);
		font: inherit;
	}
	.field input[aria-invalid='true'] {
		border-color: var(--danger);
	}
	.missing {
		margin: 0;
		color: var(--bad-text);
		font-size: var(--text-small);
	}
</style>
