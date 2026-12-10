<script lang="ts">
	// "How it fits you", from the approved suggestion mockups (Trevor, 2026-12-03): the singer's
	// range against the song's, as written and at the suggested key, and why it is suggested.
	import type { SuggestedSong } from '#lib/core/suggest/rank.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import type { SingerVoiceView } from '#lib/core/suggest/voices.ts';
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ChevronLeft } from '#lib/ui/icons.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { badgeOf, keysText, noteName, whyOf } from '#lib/ui/suggest-format.ts';

	let {
		suggestion,
		voice,
		duet,
		onback,
		onadd,
		onnotforme
	}: {
		suggestion: SuggestedSong;
		voice: SingerVoiceView | null;
		duet: boolean;
		onback: () => void;
		onadd: (key: number) => void;
		onnotforme: () => void;
	} = $props();

	const fit = $derived(suggestion.fit);
	const range = $derived(suggestion.range);
	const summary = $derived(voice?.summary ?? null);
	const keyShift = $derived(fit?.keyShift ?? 0);
	const octave = $derived(fit?.octaves[0] ?? 0);
	const shift = $derived(keyShift + 12 * octave);
	const badge = $derived(badgeOf(suggestion, duet));

	/** The scale of the bars: whole octaves from C around everything shown. */
	const scale = $derived.by(() => {
		const notes: number[] = [];
		if (summary) notes.push(summary.floor, summary.ceiling);
		if (range) notes.push(range.low, range.high, range.low + shift, range.high + shift);
		if (!notes.length) return { low: 48, high: 84 };
		const low = Math.floor(Math.min(...notes) / 12) * 12;
		const high = Math.max(low + 24, Math.ceil((Math.max(...notes) + 1) / 12) * 12);
		return { low, high };
	});
	const ticks = $derived(Array.from({ length: (scale.high - scale.low) / 12 + 1 }, (_, i) => scale.low + i * 12));

	/** Inline-start and size of a span on the scale, in percent. */
	function span(from: number, to: number): string {
		const width = scale.high - scale.low;
		const start = ((Math.min(from, to) - scale.low) / width) * 100;
		const size = ((Math.abs(to - from) + 1) / width) * 100;
		return `inset-inline-start: ${start.toFixed(1)}%; inline-size: ${Math.min(size, 100 - start).toFixed(1)}%`;
	}

	const reasons = $derived.by(() => {
		const out: string[] = [];
		const d = suggestion.detail;
		if (d) {
			out.push(m.suggest_why_comfort({ percent: formatPercent(d.comfortShare) }));
			out.push(
				d.top > d.ceiling
					? m.suggest_why_top_above({ note: noteName(d.top), top: noteName(d.ceiling) })
					: m.suggest_why_top_ok({ note: noteName(d.top), top: noteName(d.ceiling) })
			);
		}
		if (fit && voice) {
			const score = Math.round(fit.predicted * 100);
			out.push(voice.songs ? m.suggest_why_expected_songs({ score, count: voice.songs }) : m.suggest_why_expected_check({ score }));
		}
		if (fit?.source === 'artist') out.push(m.suggest_why_guess_artist({ artist: suggestion.song.artist }));
		else if (fit?.source === 'voice-type') out.push(m.suggest_why_guess_voice());
		else if (!range) out.push(m.suggest_why_unknown());
		const why = whyOf(suggestion.reason, suggestion.song.artist);
		if (why !== suggestion.song.artist) out.push(why);
		return out;
	});
</script>

<div class="fit">
	<header>
		<button class="btn icon ghost" onclick={onback} aria-label={m.suggest_back()}><ChevronLeft size={20} aria-hidden="true" /></button>
		<CardTitle>{m.suggest_fit_title()}</CardTitle>
	</header>

	<section class="song">
		<SongArt song={suggestion.song} size={64} radius={12} />
		<div class="text">
			<strong dir="auto">{suggestion.song.title}</strong>
			<span dir="auto">{suggestion.song.artist}</span>
			{#if badge}<span class="badge {badge.tone}">{badge.text}</span>{/if}
		</div>
	</section>

	{#if summary || range}
		<section class="ranges" aria-label={m.suggest_ranges()}>
			<div class="title">
				<h3>{m.suggest_ranges()}</h3>
				<span>{m.suggest_scale({ low: noteName(scale.low), high: noteName(scale.high) })}</span>
			</div>
			<div class="bar-row">
				<span>
					{#if summary}{m.suggest_you_range({ low: noteName(summary.comfort.low), high: noteName(summary.comfort.high), top: noteName(summary.ceiling) })}{:else}{m.suggest_you_unknown()}{/if}
				</span>
				<div class="bar">
					{#if summary}
						<div class="reach you" style={span(summary.floor, summary.ceiling)}></div>
						<div class="core you" style={span(summary.comfort.low, summary.comfort.high)}></div>
					{/if}
				</div>
			</div>
			{#if range}
				<div class="bar-row">
					<span>{m.suggest_as_written({ low: noteName(range.low), high: noteName(range.high) })}</span>
					<div class="bar">
						<div class="reach song" style={span(range.low, range.high)}></div>
						<div class="core song" style={span(range.tessLow, range.tessHigh)}></div>
					</div>
				</div>
				{#if shift !== 0}
					{@const low = noteName(range.low + shift)}
					{@const high = noteName(range.high + shift)}
					<div class="bar-row">
						<span class="moved">
							{#if keyShift}{m.suggest_at_keys({ keys: keysText(keyShift), count: Math.abs(keyShift), low, high })}{:else if octave < 0}{m.suggest_octave_lower({ low, high })}{:else}{m.suggest_octave_higher({ low, high })}{/if}
						</span>
						<div class="bar">
							<div class="reach moved" style={span(range.low + shift, range.high + shift)}></div>
							<div class="core moved" style={span(range.tessLow + shift, range.tessHigh + shift)}></div>
						</div>
					</div>
				{/if}
			{/if}
			<div class="ticks" aria-hidden="true">
				{#each ticks as tick (tick)}<span>{noteName(tick)}</span>{/each}
			</div>
			<span class="note">{m.suggest_bars_note()}</span>
		</section>
	{/if}

	{#if reasons.length}
		<section class="why">
			<h3>{m.suggest_why_title()}</h3>
			<ul>
				{#each reasons as reason, i (i)}<li dir="auto">{reason}</li>{/each}
			</ul>
		</section>
	{/if}

	<div class="actions">
		<button class="btn primary" onclick={() => onadd(keyShift)}>
			{keyShift ? m.suggest_add_at_keys({ keys: keysText(keyShift), count: Math.abs(keyShift) }) : m.suggest_add()}
		</button>
		<div class="two">
			{#if keyShift}<button class="btn" onclick={() => onadd(0)}>{m.suggest_add_as_written()}</button>{/if}
			<button class="btn" onclick={onnotforme}>{m.suggest_not_for_me()}</button>
		</div>
	</div>
</div>

<style>
	.fit {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	header {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	h3 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 16px;
	}
	.song,
	.ranges {
		padding: 14px;
		border-radius: 16px;
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.song {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.text {
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.text strong {
		font-size: 18px;
	}
	.text span {
		font-size: 14px;
		color: var(--muted);
	}
	.badge {
		align-self: flex-start;
		padding: 2px 8px;
		border-radius: var(--radius-pill);
		font-size: 12px !important;
		font-weight: 700;
	}
	.badge.fits {
		background: var(--good-bg);
		color: var(--good-text) !important;
	}
	.badge.key {
		background: var(--warn-bg);
		color: var(--gold) !important;
	}
	.badge.stretch {
		background: var(--bad-bg);
		color: var(--bad-text) !important;
	}
	.badge.unknown {
		background: var(--surface-3);
	}
	.ranges {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.title {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
	}
	.title span,
	.note,
	.ticks {
		font-size: 12.5px;
		color: var(--muted);
	}
	.bar-row {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 13px;
		color: var(--muted);
	}
	.bar-row .moved {
		color: var(--gold);
		font-weight: 700;
	}
	.bar {
		position: relative;
		height: 18px;
		border-radius: 9px;
		background: var(--bg);
		overflow: hidden;
	}
	.bar div {
		position: absolute;
		top: 0;
		bottom: 0;
		border-radius: 9px;
	}
	.reach.you {
		background: var(--fit-you-reach);
	}
	.core.you {
		background: var(--accent);
	}
	.reach.song {
		background: var(--fit-song-reach);
	}
	.core.song {
		background: var(--fit-song);
	}
	.reach.moved {
		background: var(--fit-moved-reach);
	}
	.core.moved {
		background: var(--gold);
	}
	.ticks {
		display: flex;
		justify-content: space-between;
	}
	.why {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.why ul {
		margin: 0;
		padding-inline-start: 18px;
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 14.5px;
		line-height: 1.35;
	}
	.actions {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-top: 14px;
		border-top: 1px solid var(--surface-3);
	}
	.actions .primary {
		min-height: 52px;
		font-size: 16px;
	}
	.two {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
		gap: 8px;
	}
</style>
