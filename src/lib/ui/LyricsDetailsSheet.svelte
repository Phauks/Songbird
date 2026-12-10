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
	import { lyricsDetailsOpen } from '#lib/client/lyrics-details.svelte.ts';
	import { sameSong } from '#lib/client/song-actions.ts';
	import { prepFailure } from '#lib/client/words.ts';
	import { alignerModel, lrclibEntryUrl, timedSync, type LyricsDetails, type LyricsDetailsAnswer } from '#lib/core/lyrics/details.ts';
	import { FAR_LENGTH, lrclibSync, type FoundLyrics, type LrclibSync } from '#lib/core/lyrics/found.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import PrepTrack from '#lib/ui/PrepTrack.svelte';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { Check, Copy } from '#lib/ui/icons.ts';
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
	/** What LRCLIB has for the song, in one word, and what that means (Trevor, 2026-12-09: "show synced, word synced or other status"). */
	const SYNC = {
		words: [m.lyrics_sync_words, m.lyrics_sync_words_note],
		lines: [m.lyrics_sync_lines, m.lyrics_sync_lines_note],
		plain: [m.lyrics_sync_plain, m.lyrics_sync_plain_note]
	} as const;
	type Sync = keyof typeof SYNC;
	const shownSync = (sync: LrclibSync | null): Sync | null => (sync === 'words' || sync === 'lines' || sync === 'plain' ? sync : null);
	const ESTIMATE = { good: m.lyrics_details_good, fair: m.lyrics_details_fair, rough: m.lyrics_details_rough };

	/** The entry line under "LRCLIB": its number and how its length compares with the catalogue's. */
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
		const seconds = (Math.round(Math.abs(d.lineShift ?? 0) * 10) / 10).toFixed(1);
		if (!d.lineShift || seconds === '0.0') return m.lyrics_details_lines_kept();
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
	const timing = $derived.by((): { words: string; note?: string } => {
		if (!inRoom) return { words: m.lyrics_details_timing_not_started(), note: m.lyrics_details_timing_add() };
		if (prep?.step === 'failed') return { words: prepFailure(prep) };
		if (prep?.step === 'lyrics' || prep?.detail?.lyrics === 'working') return { words: m.lyrics_details_timing_now() };
		return { words: m.lyrics_details_timing_waiting() };
	});

	function expectedNote(f: FoundLyrics): string {
		if (!f.lineTimes) return m.lyrics_details_expected_plain();
		if (f.lrclibSeconds !== undefined && song && Math.abs(f.lrclibSeconds - song.duration) > FAR_LENGTH) return m.lyrics_details_expected_far();
		return m.lyrics_details_expected_good();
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
				[m.lyrics_details_words(), [d.wordsFrom === 'lrclib' ? m.lyrics_details_words_lrclib() : m.lyrics_details_words_sent(), entryLine(d.lrclibId, d.lrclibSeconds)].filter(Boolean).join(', ')],
				...(shownSync(timedSync(d)) ? [[m.lyrics_sync_title(), SYNC[shownSync(timedSync(d))!][0]()] as [string, string]] : []),
				[m.lyrics_details_line_times(), lineTimes(d)],
				[m.lyrics_details_word_times(), `${wordSource(d)}, ${wordTimes(d)}`],
				[m.lyrics_details_squeezed(), m.lyrics_details_percent({ percent: String(percent(d.squeezed)) })],
				[m.lyrics_details_filled(), m.lyrics_details_percent({ percent: String(percent(d.filled)) })]
			);
		} else if (f && !nothing(f)) {
			rows.push(
				[m.lyrics_details_timing(), timing.words],
				[m.lyrics_details_expected(), f.expected === 'fair' ? ESTIMATE.fair() : ESTIMATE.good()],
				[m.lyrics_details_words(), [m.lyrics_details_words_lrclib(), entryLine(f.lrclibId, f.lrclibSeconds)].filter(Boolean).join(', ')],
				...(shownSync(lrclibSync(f)) ? [[m.lyrics_sync_title(), SYNC[shownSync(lrclibSync(f))!][0]()] as [string, string]] : []),
				[m.lyrics_details_lines(), m.lyrics_details_lines_count({ lines: String(f.lines), words: String(f.words) })]
			);
		} else {
			rows.push([m.lyrics_details_words(), nothing(f) ?? '']);
		}
		if (recording) rows.push([m.lyrics_details_recording(), m.lyrics_details_youtube({ channel: recording.channel ?? recording.title, ref: recording.ref })]);
		if (d) rows.push([m.lyrics_details_timed_with(), timedWith(d)]);
		return [song ? `${song.title} · ${song.artist} (${song.id})` : '', ...rows.map(([k, v]) => `${k}: ${v}`)].join('\n');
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
			<dt>{m.lyrics_details_recording()}</dt>
			<dd dir="auto">{m.lyrics_details_youtube({ channel: recording.channel ?? recording.title, ref: recording.ref })}</dd>
		</div>
	{/if}
{/snippet}

{#snippet entry(id: number | undefined, seconds: number | undefined)}
	{m.lyrics_details_words_lrclib()}
	{#if id !== undefined}· <a href={lrclibEntryUrl(id)} target="_blank" rel="noreferrer">{m.lyrics_details_open_entry()}</a>{/if}
	{#if entryLine(id, seconds)}<small>{entryLine(id, seconds)}</small>{/if}
{/snippet}

{#snippet syncRow(sync: Sync | null)}
	{#if sync}
		<div class="row">
			<dt>{m.lyrics_sync_title()}</dt>
			<dd>{SYNC[sync][0]()}<small>{SYNC[sync][1]()}</small></dd>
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
					<dt>{m.lyrics_details_estimate()}</dt>
					<dd>
						<span class="estimate {d.estimate}"><span class="dot" aria-hidden="true"></span>{ESTIMATE[d.estimate]()}</span>
						<small>{m.lyrics_details_estimate_note()}</small>
					</dd>
				</div>
				<div class="row">
					<dt>{m.lyrics_details_words()}</dt>
					<dd>
						{#if d.wordsFrom === 'lrclib'}{@render entry(d.lrclibId, d.lrclibSeconds)}{:else}{m.lyrics_details_words_sent()}{/if}
					</dd>
				</div>
				{@render syncRow(shownSync(timedSync(d)))}
				<div class="row">
					<dt>{m.lyrics_details_line_times()}</dt>
					<dd>{lineTimes(d)}{#if d.placement === 'line-times+transcript'}<small>{m.lyrics_details_lines_some_heard()}</small>{/if}</dd>
				</div>
				<div class="row">
					<dt>{m.lyrics_details_word_times()}</dt>
					<dd>{wordSource(d)}<small>{wordTimes(d)}</small></dd>
				</div>
				<div class="row">
					<dt>{m.lyrics_details_squeezed()}</dt>
					<dd>{m.lyrics_details_percent({ percent: String(percent(d.squeezed)) })}<small>{m.lyrics_details_squeezed_note()}</small></dd>
				</div>
				<div class="row">
					<dt>{m.lyrics_details_filled()}</dt>
					<dd>{m.lyrics_details_percent({ percent: String(percent(d.filled)) })}<small>{m.lyrics_details_filled_note()}</small></dd>
				</div>
				{@render recordingRow()}
				<div class="row">
					<dt>{m.lyrics_details_timed_with()}</dt>
					<dd>{timedWith(d)}</dd>
				</div>
			</dl>
		{:else if answer && answer.found && !nothing(answer.found)}
			{@const f = answer.found}
			<dl class="rows">
				<div class="row">
					<dt>{m.lyrics_details_timing()}</dt>
					<dd>
						{timing.words}
						{#if timing.note}<small>{timing.note}</small>{/if}
						{#if inRoom && prep?.step !== 'failed'}<span class="track"><PrepTrack {prep} title={song.title} /></span>{/if}
					</dd>
				</div>
				<div class="row">
					<dt>{m.lyrics_details_expected()}</dt>
					<dd>
						<span class="estimate {f.expected}"><span class="dot" aria-hidden="true"></span>{f.expected === 'fair' ? ESTIMATE.fair() : ESTIMATE.good()}</span>
						<small>{expectedNote(f)}</small>
					</dd>
				</div>
				<div class="row">
					<dt>{m.lyrics_details_words()}</dt>
					<dd>{@render entry(f.lrclibId, f.lrclibSeconds)}</dd>
				</div>
				{@render syncRow(shownSync(lrclibSync(f)))}
				<div class="row">
					<dt>{m.lyrics_details_lines()}</dt>
					<dd>{m.lyrics_details_lines_count({ lines: String(f.lines), words: String(f.words) })}</dd>
				</div>
				{@render recordingRow()}
			</dl>
			<p class="later">{m.lyrics_details_later()}</p>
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
		grid-template-columns: 150px minmax(0, 1fr);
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
		color: var(--muted);
		font-size: var(--text-small);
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
	a {
		color: var(--accent);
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
	.later {
		margin: 0;
		padding: 12px 0 4px;
		border-top: 1px solid var(--border);
		color: var(--faint);
		font-size: var(--text-small);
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
