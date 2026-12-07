<script lang="ts">
	// Lyrics details (approved mockup, Trevor 2026-12-06: https://claude.ai/artifact/DzVg5z71yrzYUTHkZrtJ6V
	// round 6, "okay"): where a song's words and times came from, how the timing went and our own
	// estimate of it, for diagnostics. Host only; opens from the "..." menu of a queue row, of the
	// song on stage and of any song. Rules: src/lib/core/lyrics/details.ts. Timing reports from the
	// same mockup are parked (Trevor, 2026-12-06: "defer song timing reports for later").
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDuration } from '#lib/client/room.svelte.ts';
	import { lyricsDetailsOpen } from '#lib/client/lyrics-details.svelte.ts';
	import { alignerModel, lrclibEntryUrl, type LyricsDetails } from '#lib/core/lyrics/details.ts';
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { Check, Copy } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, hostKey }: { room: RoomConnection | null; hostKey: string } = $props();

	const song = $derived(lyricsDetailsOpen.song);
	const prep = $derived(song ? room?.prep[song.id] : undefined);
	let details = $state<LyricsDetails | null>(null);
	let loaded = $state(false);
	let copied = $state(false);

	$effect(() => {
		const id = song?.id;
		details = null;
		loaded = false;
		copied = false;
		if (!id) return;
		let live = true;
		fetch(`/api/songs/${encodeURIComponent(id)}/lyrics-details`, { headers: { 'x-songbird-key': hostKey } })
			.then((response) => (response.ok ? (response.json() as Promise<LyricsDetails>) : null))
			.catch(() => null)
			.then((answer) => {
				if (!live) return;
				details = answer;
				loaded = true;
			});
		return () => {
			live = false;
		};
	});

	const percent = (share: number) => Math.round(share * 100);
	const ESTIMATE = { good: m.lyrics_details_good, fair: m.lyrics_details_fair, rough: m.lyrics_details_rough };

	function wordsSub(d: LyricsDetails): string {
		if (d.lrclibId === undefined) return '';
		if (d.lrclibSeconds === undefined || !song) return m.lyrics_details_entry({ id: String(d.lrclibId) });
		const length = formatDuration(d.lrclibSeconds);
		return Math.abs(d.lrclibSeconds - song.duration) <= 2
			? m.lyrics_details_entry_same({ id: String(d.lrclibId), length })
			: m.lyrics_details_entry_off({ id: String(d.lrclibId), length, catalogue: formatDuration(song.duration) });
	}

	function lineTimes(d: LyricsDetails): string {
		if (d.placement === 'spread') return m.lyrics_details_lines_spread();
		if (d.placement === 'transcript') return m.lyrics_details_lines_heard();
		const seconds = (Math.round(Math.abs(d.lineShift ?? 0) * 10) / 10).toFixed(1);
		if (!d.lineShift || seconds === '0.0') return m.lyrics_details_lines_kept();
		return d.lineShift > 0 ? m.lyrics_details_lines_later({ seconds }) : m.lyrics_details_lines_earlier({ seconds });
	}

	function wordTimes(d: LyricsDetails): string {
		if (!d.wordTimedLines) return m.lyrics_details_word_none();
		if (!d.repairedLines) return m.lyrics_details_word_unused();
		return m.lyrics_details_word_used({ used: String(d.repairedLines), lines: String(d.lines) });
	}

	const recording = $derived(prep?.source?.sourceId === 'youtube' ? prep.source : null);

	function timedWith(d: LyricsDetails): string {
		const model = d.aligner ? alignerModel(d.aligner) : '';
		if (d.timingVersion === undefined) return model;
		return m.lyrics_details_timed_line({ version: String(d.timingVersion), model });
	}

	/** The rows as plain text, for pasting into a bug report or a message. */
	function asText(d: LyricsDetails): string {
		const rows: [string, string][] = [
			[m.lyrics_details_estimate(), ESTIMATE[d.estimate]()],
			[m.lyrics_details_words(), [d.wordsFrom === 'lrclib' ? m.lyrics_details_words_lrclib() : m.lyrics_details_words_sent(), wordsSub(d)].filter(Boolean).join(', ')],
			[m.lyrics_details_line_times(), lineTimes(d)],
			[m.lyrics_details_word_times(), `${m.lyrics_details_word_aligner()}, ${wordTimes(d)}`],
			[m.lyrics_details_squeezed(), m.lyrics_details_percent({ percent: String(percent(d.squeezed)) })],
			[m.lyrics_details_filled(), m.lyrics_details_percent({ percent: String(percent(d.filled)) })],
			...(recording ? [[m.lyrics_details_recording(), m.lyrics_details_youtube({ channel: recording.channel ?? recording.title, ref: recording.ref })] as [string, string]] : []),
			[m.lyrics_details_timed_with(), timedWith(d)]
		];
		return [song ? `${song.title} · ${song.artist} (${song.id})` : '', ...rows.map(([k, v]) => `${k}: ${v}`)].join('\n');
	}

	async function copy() {
		if (!details) return;
		try {
			await navigator.clipboard.writeText(asText(details));
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			copied = false;
		}
	}
</script>

{#if song}
	<Sheet title={m.lyrics_details_title()} place="side" onclose={() => lyricsDetailsOpen.close()}>
		<p class="song" dir="auto">{m.lyrics_details_song_line({ title: song.title, artist: song.artist })}</p>
		{#if !loaded}
			<div class="rows" aria-busy="true">
				{#each [0, 1, 2, 3] as placeholder (placeholder)}<span class="row skel" aria-hidden="true"></span>{/each}
			</div>
		{:else if !details}
			<p class="empty">{prep?.lyricsPending ? m.lyrics_details_waiting() : m.lyrics_details_none()}</p>
		{:else}
			{@const d = details}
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
						{d.wordsFrom === 'lrclib' ? m.lyrics_details_words_lrclib() : m.lyrics_details_words_sent()}
						{#if d.lrclibId !== undefined}· <a href={lrclibEntryUrl(d.lrclibId)} target="_blank" rel="noreferrer">{m.lyrics_details_open_entry()}</a>{/if}
						{#if wordsSub(d)}<small>{wordsSub(d)}</small>{/if}
					</dd>
				</div>
				<div class="row">
					<dt>{m.lyrics_details_line_times()}</dt>
					<dd>{lineTimes(d)}{#if d.placement === 'line-times+transcript'}<small>{m.lyrics_details_lines_some_heard()}</small>{/if}</dd>
				</div>
				<div class="row">
					<dt>{m.lyrics_details_word_times()}</dt>
					<dd>{m.lyrics_details_word_aligner()}<small>{wordTimes(d)}</small></dd>
				</div>
				<div class="row">
					<dt>{m.lyrics_details_squeezed()}</dt>
					<dd>{m.lyrics_details_percent({ percent: String(percent(d.squeezed)) })}<small>{m.lyrics_details_squeezed_note()}</small></dd>
				</div>
				<div class="row">
					<dt>{m.lyrics_details_filled()}</dt>
					<dd>{m.lyrics_details_percent({ percent: String(percent(d.filled)) })}<small>{m.lyrics_details_filled_note()}</small></dd>
				</div>
				{#if recording}
					<div class="row">
						<dt>{m.lyrics_details_recording()}</dt>
						<dd dir="auto">{m.lyrics_details_youtube({ channel: recording.channel ?? recording.title, ref: recording.ref })}</dd>
					</div>
				{/if}
				<div class="row">
					<dt>{m.lyrics_details_timed_with()}</dt>
					<dd>{timedWith(d)}</dd>
				</div>
			</dl>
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
