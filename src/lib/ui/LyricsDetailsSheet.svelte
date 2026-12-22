<script lang="ts">
	// Lyrics details (approved mockup, Trevor 2026-12-06: https://claude.ai/artifact/DzVg5z71yrzYUTHkZrtJ6V
	// round 6, "okay"): where a song's words and times came from, how the timing went and our own
	// estimate of it, for diagnostics. Host only; opens from the "..." menu of any song. Before its
	// words are timed, and for songs not in the queue, it shows what LRCLIB has and an expected
	// estimate (approved mockup, Trevor 2026-12-07 "ok": https://claude.ai/artifact/FdRmDAhVQ5dyPY8qcSx7AV).
	// Rules: src/lib/core/lyrics/details.ts and found.ts. Timing reports from the first mockup are
	// parked (Trevor, 2026-12-06: "defer song timing reports for later").
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { formatDecimal } from '#lib/client/language.svelte.ts';
	import { lyricsDetailsOpen } from '#lib/client/lyrics-details.svelte.ts';
	import { sameSong } from '#lib/client/song-actions.ts';
	import { prepFailure } from '#lib/client/words.ts';
	import { alignerModel, ESTIMATE_LIMITS, lrclibEntryUrl, timedSync, type LyricsDetails, type LyricsDetailsAnswer } from '#lib/core/lyrics/details.ts';
	import { FAR_LENGTH, lrclibSync, type FoundLyrics, type LrclibSync } from '#lib/core/lyrics/found.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import InfoNote from '#lib/ui/InfoNote.svelte';
	import PrepTrack from '#lib/ui/PrepTrack.svelte';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { Check, Copy, ExternalLink } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, hostKey }: { room: RoomConnection | null; hostKey: string } = $props();

	const asked = $derived(lyricsDetailsOpen.song);
	/** The room's own copy of the song when it is queued, playing or sung, so its prep and files match. */
	const inRoom = $derived.by((): Song | null => {
		const state = room?.state;
		if (!asked || !state) return null;
		const entries = [state.nowPlaying, ...state.queue, ...state.history];
		return entries.find((entry) => entry && sameSong(entry.song, asked))?.song ?? null;
	});
	const song = $derived(inRoom ?? asked);
	const prep = $derived(song ? room?.prep[song.id] : undefined);
	let answer = $state<LyricsDetailsAnswer | null>(null);
	let loaded = $state(false);
	let copied = $state(false);

	/** Asks again once the words are timed, so the sheet turns into the timing details. */
	const timedNow = $derived(!!prep && prep.step === 'ready' && !prep.lyricsPending);

	$effect(() => {
		const target = song;
		void timedNow;
		answer = null;
		loaded = false;
		copied = false;
		if (!target) return;
		let live = true;
		const query = new URLSearchParams({ title: target.title, artist: target.artist, duration: String(Math.round(target.duration)) });
		if (target.album) query.set('album', target.album);
		fetch(`/api/songs/${encodeURIComponent(target.id)}/lyrics-details?${query}`, { headers: { 'x-songbird-key': hostKey } })
			.then((response) => (response.ok ? (response.json() as Promise<LyricsDetailsAnswer>) : null))
			.catch(() => null)
			.then((got) => {
				if (!live) return;
				answer = got;
				loaded = true;
			});
		return () => {
			live = false;
		};
	});

	const percent = (share: number) => Math.round(share * 100);
	/** What LRCLIB has for the song, in one word (Trevor, 2026-12-09: "show synced, word synced or other status"). */
	const SYNC = { words: m.lyrics_sync_words, lines: m.lyrics_sync_lines, plain: m.lyrics_sync_plain } as const;
	type Sync = keyof typeof SYNC;
	const shownSync = (sync: LrclibSync | null): Sync | null => (sync === 'words' || sync === 'lines' || sync === 'plain' ? sync : null);
	const ESTIMATE = { good: m.lyrics_details_good, fair: m.lyrics_details_fair, rough: m.lyrics_details_rough };
	/** The estimate's limits, as the note beside it states them (details.ts `ESTIMATE_LIMITS`). */
	const estimateNote = $derived(m.lyrics_details_estimate_note({
		fairSqueezed: String(percent(ESTIMATE_LIMITS.fairSqueezed)),
		fairFilled: String(percent(ESTIMATE_LIMITS.fairFilled)),
		roughSqueezed: String(percent(ESTIMATE_LIMITS.roughSqueezed)),
		roughFilled: String(percent(ESTIMATE_LIMITS.roughFilled))
	}));

	/** The LRCLIB entry's number and how its length compares with the catalogue's, for the copied details only: on
	 * the screen the open in new tab button leads to the entry (Trevor, 2026-12-10: "you don't need to state the
	 * entry and length, since we have the open in new tab area"). */
	function entryLine(id: number | undefined, seconds: number | undefined): string {
		if (id === undefined) return '';
		if (seconds === undefined || !song) return m.lyrics_details_entry({ id: String(id) });
		const length = formatDuration(seconds);
		return Math.abs(seconds - song.duration) <= 2
			? m.lyrics_details_entry_same({ id: String(id), length })
			: m.lyrics_details_entry_off({ id: String(id), length, catalogue: formatDuration(song.duration) });
	}

	function lineTimes(d: LyricsDetails): string {
		if (d.placement === 'spread') return m.lyrics_details_lines_spread();
		if (d.placement === 'transcript') return m.lyrics_details_lines_heard();
		const shift = Math.round(Math.abs(d.lineShift ?? 0) * 10) / 10;
		const seconds = formatDecimal(shift, 1);
		if (!d.lineShift || !shift) return m.lyrics_details_lines_kept();
		return d.lineShift > 0 ? m.lyrics_details_lines_later({ seconds }) : m.lyrics_details_lines_earlier({ seconds });
	}

	/** The Word timing choice the song was timed with; songs timed before the setting say the aligner. */
	function wordSource(d: LyricsDetails): string {
		if (!d.timedWith) return m.lyrics_details_word_aligner();
		return {
			'songbird-lrclib': m.lyrics_timing_songbird_lrclib,
			songbird: m.lyrics_timing_songbird,
			'lrclib-first': m.lyrics_timing_lrclib_first,
			'lrclib-only': m.lyrics_timing_lrclib_only
		}[d.timedWith]();
	}

	function wordTimes(d: LyricsDetails): string {
		if (!d.wordTimedLines) return m.lyrics_details_word_none();
		if (d.timedWith === 'songbird') return m.lyrics_details_word_off();
		const used = String(d.repairedLines);
		const lines = String(d.lines);
		if (d.timedWith === 'lrclib-first') return m.lyrics_details_word_first({ used, lines, rest: String(d.lines - d.repairedLines) });
		if (d.timedWith === 'lrclib-only') return m.lyrics_details_word_only({ used, lines });
		if (!d.repairedLines) return m.lyrics_details_word_unused();
		return m.lyrics_details_word_used({ used, lines });
	}

	const recording = $derived(prep?.source?.sourceId === 'youtube' ? prep.source : null);

	function timedWith(d: LyricsDetails): string {
		const model = d.aligner ? alignerModel(d.aligner) : '';
		if (d.timingVersion === undefined) return model;
		return m.lyrics_details_timed_line({ version: String(d.timingVersion), model });
	}

	/** Word timing before it is done: not started, waiting for the vocals, running, or why it stopped. */
	const timing = $derived.by((): string => {
		if (!inRoom) return m.lyrics_details_timing_not_started();
		if (prep?.step === 'failed') return prepFailure(prep);
		if (prep?.step === 'lyrics' || prep?.detail?.lyrics === 'working') return m.lyrics_details_timing_now();
		return m.lyrics_details_timing_waiting();
	});
	/** The note beside "Word timing": what it is, and how to start it for a song not in the queue. */
	const timingNote = $derived([m.lyrics_details_timing_note(), ...(inRoom ? [] : [m.lyrics_details_timing_add()])].join('\n'));

	/** The note beside "Expected timing": why this song is not Good, when it is not, then the share of words each level
	 * stands for (our own reading of docs/lyrics.md: with line times 92% and 87% of words landed within 0.3 s on the
	 * test songs, with plain words 61 to 86%). Kept to the percents (Trevor, 2026-12-10: "just show percents. dont be verbose"). */
	function expectedNote(f: FoundLyrics): string {
		const levels = m.lyrics_details_expected_note();
		if (!f.lineTimes) return `${m.lyrics_details_expected_plain()}\n${levels}`;
		if (f.lrclibSeconds !== undefined && song && Math.abs(f.lrclibSeconds - song.duration) > FAR_LENGTH) return `${m.lyrics_details_expected_far({ seconds: String(FAR_LENGTH) })}\n${levels}`;
		return levels;
	}

	/** Why there is nothing to time, when LRCLIB has no words for the song. */
	function nothing(f: FoundLyrics | null): string | null {
		if (!f) return m.lyrics_details_no_answer();
		if (!f.found) return m.lyrics_details_not_found();
		if (f.instrumental || f.lines === 0) return m.lyrics_details_instrumental();
		return null;
	}

	/** The rows as plain text, for pasting into a bug report or a message. */
	function asText(a: LyricsDetailsAnswer): string {
		const rows: [string, string][] = [];
		const d = a.timed;
		const f = a.found;
		if (d) {
			rows.push(
				[m.lyrics_details_estimate(), ESTIMATE[d.estimate]()],
				[m.lyrics_details_source(), [d.wordsFrom === 'lrclib' ? m.lyrics_details_words_lrclib() : m.lyrics_details_words_sent(), entryLine(d.lrclibId, d.lrclibSeconds)].filter(Boolean).join(', ')],
				...(shownSync(timedSync(d)) ? [[m.lyrics_sync_title(), SYNC[shownSync(timedSync(d))!]()] as [string, string]] : []),
				[m.lyrics_details_lines(), String(d.lines)],
				[m.lyrics_details_words(), String(d.words)],
				[m.lyrics_details_line_times(), lineTimes(d)],
				[m.lyrics_details_word_times(), `${wordSource(d)}, ${wordTimes(d)}`],
				[m.lyrics_details_squeezed(), m.lyrics_details_percent({ percent: String(percent(d.squeezed)) })],
				[m.lyrics_details_filled(), m.lyrics_details_percent({ percent: String(percent(d.filled)) })]
			);
		} else if (f && !nothing(f)) {
			rows.push(
				[m.lyrics_details_timing(), timing],
				[m.lyrics_details_expected(), f.expected === 'fair' ? ESTIMATE.fair() : ESTIMATE.good()],
				[m.lyrics_details_source(), [m.lyrics_details_words_lrclib(), entryLine(f.lrclibId, f.lrclibSeconds)].filter(Boolean).join(', ')],
				...(shownSync(lrclibSync(f)) ? [[m.lyrics_sync_title(), SYNC[shownSync(lrclibSync(f))!]()] as [string, string]] : []),
				[m.lyrics_details_lines(), String(f.lines)],
				[m.lyrics_details_words(), String(f.words)]
			);
		} else {
			rows.push([m.lyrics_details_source(), nothing(f) ?? '']);
		}
		if (recording) rows.push([m.lyrics_details_recording(), m.lyrics_details_youtube({ channel: recording.channel ?? recording.title, ref: recording.ref })]);
		if (d) rows.push([m.lyrics_details_timed_with(), timedWith(d)]);
		return [song ? `${m.lyrics_details_song_line({ title: song.title, artist: song.artist })} (${song.id})` : '', ...rows.map(([k, v]) => `${k}: ${v}`)].join('\n');
	}

	async function copy() {
		if (!answer) return;
		try {
			await navigator.clipboard.writeText(asText(answer));
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			copied = false;
		}
	}
</script>

{#snippet recordingRow()}
	{#if recording}
		<div class="row">
			{@render name(m.lyrics_details_recording())}
			<dd dir="auto">{m.lyrics_details_youtube({ channel: recording.channel ?? recording.title, ref: recording.ref })}</dd>
		</div>
	{/if}
{/snippet}

<!-- A row's name, with an (i) button for what it means in place of a line of text under the value
     (Trevor, 2026-12-10: "add an info button for the various timings so we don't have to have a description"). -->
{#snippet name(label: string, note?: string)}
	<dt>
		{label}
		{#if note}<InfoNote label={m.lyrics_details_about({ name: label })} text={note} />{/if}
	</dt>
{/snippet}

{#snippet entry(id: number | undefined)}
	<span class="source">
		{m.lyrics_details_words_lrclib()}
		{#if id !== undefined}
			<a class="btn icon" href={lrclibEntryUrl(id)} target="_blank" rel="noreferrer" aria-label={m.lyrics_details_open_entry()} title={m.lyrics_details_open_entry()}>
				<ExternalLink size={18} aria-hidden="true" />
			</a>
		{/if}
	</span>
{/snippet}

<!-- The lines and the words each have a row of their own (Trevor, 2026-12-10: "have a new section for words"). -->
{#snippet counts(lines: number, words: number)}
	<div class="row">
		{@render name(m.lyrics_details_lines())}
		<dd>{lines}</dd>
	</div>
	<div class="row">
		{@render name(m.lyrics_details_words())}
		<dd>{words}</dd>
	</div>
{/snippet}

{#snippet syncRow(sync: Sync | null)}
	{#if sync}
		<div class="row">
			{@render name(m.lyrics_sync_title(), m.lyrics_sync_note())}
			<dd>{SYNC[sync]()}</dd>
		</div>
	{/if}
{/snippet}

{#if song}
	<Sheet title={m.lyrics_details_title()} onclose={() => lyricsDetailsOpen.close()}>
		<p class="song" dir="auto">{m.lyrics_details_song_line({ title: song.title, artist: song.artist })}</p>
		{#if !loaded}
			<div class="rows" aria-busy="true">
				{#each [0, 1, 2, 3] as placeholder (placeholder)}<span class="row skel" aria-hidden="true"></span>{/each}
			</div>
		{:else if answer?.timed}
			{@const d = answer.timed}
			<dl class="rows">
				<div class="row">
					{@render name(m.lyrics_details_estimate(), estimateNote)}
					<dd>
						<span class="estimate {d.estimate}"><span class="dot" aria-hidden="true"></span>{ESTIMATE[d.estimate]()}</span>
					</dd>
				</div>
				<div class="row">
					{@render name(m.lyrics_details_source())}
					<dd>
						{#if d.wordsFrom === 'lrclib'}{@render entry(d.lrclibId)}{:else}{m.lyrics_details_words_sent()}{/if}
					</dd>
				</div>
				{@render syncRow(shownSync(timedSync(d)))}
				{@render counts(d.lines, d.words)}
				<div class="row">
					{@render name(m.lyrics_details_line_times(), m.lyrics_details_line_times_note())}
					<dd>{lineTimes(d)}{#if d.placement === 'line-times+transcript'}<small>{m.lyrics_details_lines_some_heard()}</small>{/if}</dd>
				</div>
				<div class="row">
					{@render name(m.lyrics_details_word_times(), m.lyrics_details_word_times_note())}
					<dd>{wordSource(d)}<small>{wordTimes(d)}</small></dd>
				</div>
				<div class="row">
					{@render name(m.lyrics_details_squeezed(), m.lyrics_details_squeezed_note())}
					<dd>{m.lyrics_details_percent({ percent: String(percent(d.squeezed)) })}</dd>
				</div>
				<div class="row">
					{@render name(m.lyrics_details_filled(), m.lyrics_details_filled_note())}
					<dd>{m.lyrics_details_percent({ percent: String(percent(d.filled)) })}</dd>
				</div>
				{@render recordingRow()}
				<div class="row">
					{@render name(m.lyrics_details_timed_with())}
					<dd>{timedWith(d)}</dd>
				</div>
			</dl>
		{:else if answer && answer.found && !nothing(answer.found)}
			{@const f = answer.found}
			<dl class="rows">
				<div class="row">
					{@render name(m.lyrics_details_timing(), timingNote)}
					<dd>
						{timing}
						{#if inRoom && prep?.step !== 'failed'}<span class="track"><PrepTrack {prep} title={song.title} /></span>{/if}
					</dd>
				</div>
				<div class="row">
					{@render name(m.lyrics_details_expected(), expectedNote(f))}
					<dd>
						<span class="estimate {f.expected}"><span class="dot" aria-hidden="true"></span>{f.expected === 'fair' ? ESTIMATE.fair() : ESTIMATE.good()}</span>
					</dd>
				</div>
				<div class="row">
					{@render name(m.lyrics_details_source())}
					<dd>{@render entry(f.lrclibId)}</dd>
				</div>
				{@render syncRow(shownSync(lrclibSync(f)))}
				{@render counts(f.lines, f.words)}
				{@render recordingRow()}
			</dl>
		{:else}
			<p class="empty">{nothing(answer?.found ?? null)}</p>
		{/if}
		{#if loaded && answer}
			<div class="actions">
				<button class="btn" onclick={copy}>
					{#if copied}<Check size={18} aria-hidden="true" />{:else}<Copy size={18} aria-hidden="true" />{/if}{m.lyrics_details_copy()}
				</button>
			</div>
		{/if}
	</Sheet>
{/if}

<style>
	.song {
		margin: -6px 0 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.rows {
		display: flex;
		flex-direction: column;
		margin: 0;
	}
	.row {
		display: grid;
		grid-template-columns: 180px minmax(0, 1fr);
		gap: 12px;
		padding: 12px 0;
		border-top: 1px solid var(--border);
	}
	.row.skel {
		height: 44px;
		border-top: none;
		margin-bottom: 8px;
		border-radius: 10px;
		background: var(--surface-2);
	}
	dt {
		display: flex;
		align-items: center;
		align-self: start;
		gap: 2px;
		min-height: 1.5em;
		color: var(--muted);
		font-size: var(--text-small);
	}
	/* The (i) button keeps its full tap size and does not make the row taller. */
	dt :global(.info) {
		margin-block: -12px;
		margin-inline-start: -8px;
	}
	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
	small {
		display: block;
		margin-top: 2px;
		color: var(--faint);
		font-size: var(--text-small);
	}
	.source {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	/* Open in a new tab: an icon button with a full tap size that does not make the row taller. */
	.source a {
		margin-block: -12px;
		margin-inline-start: -6px;
		color: var(--muted);
	}
	.track {
		display: block;
		margin-top: 8px;
	}
	.estimate {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 2px 10px;
		border-radius: 999px;
		background: var(--surface-3);
		font-weight: 700;
	}
	.estimate .dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: currentColor;
	}
	.estimate.good {
		color: var(--good-text);
	}
	.estimate.fair {
		color: var(--gold);
	}
	.estimate.rough {
		color: var(--danger);
	}
	.empty {
		color: var(--muted);
	}
	.actions {
		display: flex;
		gap: 10px;
		margin-top: 6px;
	}
	@media (max-width: 600px) {
		.row {
			grid-template-columns: minmax(0, 1fr);
			gap: 2px;
			padding: 10px 0;
		}
	}
</style>
