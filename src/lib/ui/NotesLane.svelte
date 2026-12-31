<script lang="ts">
	// The notes lane on the stage, in every style from the approved mockups (2026-12-03): A bars,
	// B one line at a time, C words on the melody, D the singer's real line plus breaks, E a small
	// meter beside the lyrics; and the music staff (approved 2026-12-05), drawn by StaffLane. Positions come from src/lib/core/singing/lane.ts; this only draws them.
	import { m } from '#lib/paraglide/messages.js';
	import { meterWords } from '#lib/client/words.ts';
	import type { SingerLive } from '#lib/client/room.svelte.ts';
	import {
		barsLayout,
		contourLines,
		firstNoteAfter,
		foldToward,
		easeRange,
		laneHasWords,
		laneViewFor,
		laneWords,
		meterReading,
		nextBreak,
		phraseAt,
		phraseLayout,
		phrases,
		phraseSpan,
		pitchY,
		playheadX,
		traceLines,
		windowRange,
		wordPitches,
		type LaneNote,
		type LaneWord,
		type PitchRange,
		type Polyline
	} from '#lib/core/singing/lane.ts';
	import { notePitch, type Melody } from '#lib/core/singing/melody.ts';
	import type { TimedLyrics } from '#lib/core/ports.ts';
	import type { LaneStyle } from '#lib/core/room/queue.ts';
	import { untrack } from 'svelte';
	import { noteAt } from '#lib/core/singing/scoring.ts';
	import type { TwoVoices } from '#lib/core/singing/two-voices.ts';
	import StaffLane from './StaffLane.svelte';
	import { keeper } from '#lib/core/stage/steady.ts';

	interface Singer {
		name: string;
		color: string;
		live?: SingerLive;
	}

	let {
		melody,
		style,
		t,
		singers,
		keyShift = 0,
		octaveFree = true,
		tolerance = 50,
		lyrics = null,
		downbeats = [],
		voices = [],
		split = false,
		scale = 1
	}: {
		melody: Melody;
		style: LaneStyle;
		/** Song time in seconds. */
		t: number;
		singers: Singer[];
		keyShift?: number;
		octaveFree?: boolean;
		tolerance?: number;
		lyrics?: TimedLyrics | null;
		/** Bar starts in seconds, for the staff's bar lines. */
		downbeats?: readonly number[];
		/**
		 * Where two singers sing at once, a second note track and each track's colour (approved mockup
		 * "Two singers at once", 2026-12-06; singing/two-voices.ts).
		 */
		voices?: readonly TwoVoices[];
		/** Bars style: give each singer half the lane while two sing at once. */
		split?: boolean;
		/** How much smaller than its own pixels the lane is drawn, on an upright Soundstage: it is narrow by what people see. */
		scale?: number;
	} = $props();

	/** The second track's notes, in song order, and the colour of each. */
	const secondNotes = $derived(voices.flatMap((v) => v.second).sort((a, b) => a.start - b.start));
	const secondMelody = $derived({ notes: secondNotes, tuningCents: melody.tuningCents });
	const secondColor = $derived(new Map(voices.flatMap((v) => v.second.map((n) => [n, v.other] as const))));
	/** Both tracks together, for fitting the lane's height to every note on screen. */
	const both = $derived(secondNotes.length ? { notes: [...melody.notes, ...secondNotes].sort((a, b) => a.start - b.start), tuningCents: melody.tuningCents } : melody);
	/** The stretch of two singers in view, if any. */
	const voiceAt = (time: number) => voices.find((v) => time >= v.span.start && time < v.span.end);
	const inView = $derived(voices.find((v) => v.span.start < t + view.after && v.span.end > t - view.before) ?? null);
	const halves = $derived(split && style === 'bars' && inView && secondNotes.length > 0);
	/** In a split lane, the half the lead track takes: the higher track goes on top. */
	const leadOnTop = $derived.by(() => {
		if (!inView) return true;
		const mid = (list: readonly { midi: number }[]) => (list.length ? [...list].map((n) => n.midi).sort((a, b) => a - b)[list.length >> 1] : 0);
		const inSpan = <T extends { start: number; end: number }>(list: readonly T[]) => list.filter((n) => n.start < inView.span.end && n.end > inView.span.start);
		return mid(inSpan(melody.notes)) >= mid(inView.second);
	});
	/** A height in one track's range, placed in that track's half when the lane is split. */
	function inHalf(y: number, lead: boolean): number {
		if (!halves) return y;
		return lead === leadOnTop ? y * 0.5 : 0.5 + y * 0.5;
	}
	/** The colour a lead note shows in a stretch of two singers, else none. */
	function leadTint(start: number, end: number): string | undefined {
		return voiceAt((start + end) / 2)?.lead;
	}

	let width = $state(0);
	let height = $state(0);
	const view = $derived(laneViewFor(width * scale));
	/** The height range fitted to the notes near the playhead, eased so a new phrase slides in. */
	const fit = $derived(windowRange(halves ? melody : both, t, keyShift, view));
	const secondRange = $derived(halves ? windowRange(secondMelody, t, keyShift, view) : null);
	let range = $state<PitchRange>(untrack(() => fit));
	let lastT = untrack(() => t);
	$effect(() => {
		const goal = fit;
		const now = t;
		range = untrack(() => easeRange(range, goal, now - lastT));
		lastT = now;
	});
	/** Pixels per semitone, for bars a little shorter than one step so neighbours never touch. */
	const barHeight = $derived(Math.max(halves ? 10 : 14, Math.min(30, ((height || 300) / (range.high - range.low)) * (halves ? 0.4 : 0.8))));
	/** One character's rough width as a share of the lane, for placing the word strip's words. */
	const charShare = $derived(width > 0 ? 13 / width : 0.012);
	/** A narrow lane has no row for words: the lyrics below it show them (Trevor approved, 2026-12-11). */
	const wordsRow = $derived(style === 'bars' && laneHasWords(width * scale));
	const strip = $derived(wordsRow ? laneWords(lyrics, t, charShare, view) : []);
	/** The next note to start, drawn brighter so the eye knows where to go. */
	const soon = $derived.by(() => {
		const n = melody.notes;
		if (noteAt(n, t) >= 0) return -1;
		const i = firstNoteAfter(n, t);
		return i < n.length && n[i].start - t < view.after ? i : -1;
	});
	/** Note colours come from the first singer being scored; the others show as their own lines. */
	const lead = $derived(singers.find((s) => s.live) ?? singers[0]);
	const shares = $derived(lead?.live?.shares ?? new Map<number, number>());
	const leadColor = $derived(lead?.color ?? '#49b6ff');
	const list = $derived(phrases(melody, lyrics));
	const current = $derived(phraseAt(list, t));
	const head = $derived(playheadX(view));

	/** Pitch rows: a faint line per semitone step of two, a stronger one each octave of C. */
	const rows = $derived.by(() => {
		const out: { y: number; strong: boolean }[] = [];
		for (let m = Math.ceil(range.low); m <= range.high; m += 2) out.push({ y: pitchY(m, range), strong: m % 12 === 0 });
		return out;
	});

	function look(n: Pick<LaneNote, 'note' | 'look' | 'share'>, own?: string): string {
		const target = own ?? leadTint(n.note.start, n.note.end);
		if (target && (n.look === 'next' || n.look === 'past')) return `background:${target};opacity:${n.look === 'past' ? 0.45 : 1}`;
		if (target && n.look === 'now') return `background:linear-gradient(90deg, ${leadColor} 0 ${Math.round(Math.min(1, n.share) * 100)}%, ${target} ${Math.round(Math.min(1, n.share) * 100)}%)`;
		switch (n.look) {
			case 'hit':
				return `background:${leadColor};box-shadow:0 0 14px ${leadColor}99`;
			case 'part':
				return `background:linear-gradient(90deg, ${leadColor} 0 ${Math.round(n.share * 100)}%, var(--lane-target, rgba(255,255,255,0.85)) ${Math.round(n.share * 100)}%)`;
			case 'miss':
				return 'background:rgba(201,188,227,0.28)';
			case 'past':
				return 'background:rgba(201,188,227,0.4)';
			case 'now':
				return `background:linear-gradient(90deg, ${leadColor} 0 ${Math.round(Math.min(1, n.share) * 100)}%, var(--lane-target, rgba(255,255,255,0.9)) ${Math.round(Math.min(1, n.share) * 100)}%)`;
			default:
				return 'background:var(--lane-target, rgba(255,255,255,0.85))';
		}
	}

	function path(lines: Polyline[], width: number, height: number): string {
		return lines.map((line) => 'M' + line.map(([x, y]) => `${(x * width).toFixed(1)} ${(y * height).toFixed(1)}`).join(' L')).join(' ');
	}

	/** The singer's dot: their latest pitch at the playhead, folded toward the note being sung. */
	function dotY(s: Singer): number | null {
		const midi = s.live?.midi;
		if (midi === null || midi === undefined) return null;
		const own = isSecond(s);
		const notes = own ? secondNotes : melody.notes;
		const i = noteAt(notes, t);
		const target = i >= 0 ? notePitch(melody, notes[i], keyShift) : null;
		return inHalf(pitchY(octaveFree && target !== null ? foldToward(midi, target) : midi, own && secondRange ? secondRange : range), !own);
	}
	/** Whether this singer sings the second track right now. */
	function isSecond(s: Singer): boolean {
		return voiceAt(t)?.other === s.color;
	}

	const bars = $derived(style === 'bars' ? barsLayout(melody, t, range, shares, keyShift, view).map((n) => ({ ...n, y: inHalf(n.y, true) })) : []);
	const secondBars = $derived(
		style === 'bars' && secondNotes.length ? barsLayout(secondMelody, t, secondRange ?? range, new Map(), keyShift, view).map((n) => ({ ...n, y: inHalf(n.y, false) })) : []
	);
	/**
	 * The bars style's notes and words sit on a track, each at its place in song seconds, and the
	 * track moves left as the song plays: one transform a frame, as on the music staff
	 * (StaffLane.svelte, thread "Cut Soundstage CPU use per frame", 2026-12-14). Song second `s` shows
	 * at `(s - (t - view.before)) / span` of the lane, the same place as before.
	 */
	const span = $derived(view.before + view.after);
	/** Where song second `s` sits on the track, in % of the lane. */
	const at = (s: number) => ((s + view.before) / span) * 100;
	type Placed = Omit<LaneNote, 'x' | 'w'>;
	const unplaced = (list: readonly LaneNote[]): Placed[] => list.map((n) => ({ index: n.index, note: n.note, y: n.y, look: n.look, share: n.share }));
	// Kept as the same objects while nothing in them changes (core/stage/steady.ts).
	const keepBars = keeper<Placed[]>();
	const keepSecond = keeper<Placed[]>();
	const keepWords = keeper<Omit<LaneWord, 'x'>[]>();
	const shownBars = $derived(keepBars(unplaced(bars)));
	const shownSecond = $derived(keepSecond(unplaced(secondBars)));
	const shownWords = $derived(keepWords(strip.map((w) => ({ key: w.key, text: w.text, at: w.at, scale: w.scale, room: w.room, state: w.state }))));
	const phrase = $derived(
		(style === 'phrase' || style === 'words') && current >= 0 ? phraseLayout(melody, list[current], t, range, shares, keyShift) : null
	);
	const nextPhrase = $derived(current >= 0 ? (list[current + 1] ?? null) : null);
	const preview = $derived(nextPhrase ? phraseLayout(melody, nextPhrase, t, range) : null);
	const words = $derived(phrase && current >= 0 ? list[current].words : []);
	const wordYs = $derived(words.length ? wordPitches(words, melody, keyShift).map((midi) => (midi === null ? null : pitchY(midi, range))) : []);
	const pause = $derived(style === 'ribbon' ? nextBreak(melody.notes, t) : null);
	const target = $derived.by(() => {
		const i = noteAt(melody.notes, t);
		return i >= 0 ? notePitch(melody, melody.notes[i], keyShift) : null;
	});
	const meter = $derived(
		style === 'meter' && lead?.live?.midi != null && target !== null ? meterReading(lead.live.midi, target, octaveFree, tolerance) : null
	);

	const W = 1000;
	const H = 300;
</script>

{#if style === 'meter'}
	<section class="meter" aria-label={m.lane_pitch_meter()}>
		<span>{m.lane_higher()}</span>
		<div class="tube">
			<div class="zone" style:height="{(tolerance / 300) * 50}%"></div>
			{#if meter}
				<div class="ball-y" style:transform="translateY({50 - meter.position * 50}%)"><div class="ball" style:background={leadColor} style:box-shadow="0 0 18px {leadColor}"></div></div>
			{/if}
		</div>
		<span>{m.lane_lower()}</span>
		<strong class:good={meter?.inTune}>{meter ? meterWords(meter.word) : (target === null ? m.lane_wait() : m.lane_sing_along())}</strong>
	</section>
{:else if style === 'staff'}
	<StaffLane {melody} {t} {singers} {keyShift} {octaveFree} {lyrics} {downbeats} {soon} {voices} {scale} />
{:else}
	<section class="lane" class:words={wordsRow} aria-label={m.lane_label()} bind:clientWidth={width} bind:clientHeight={height}>
		{#if style === 'bars'}
			<div class="field">
			{#if halves}<div class="divide"></div>{:else}{#each rows as row}<div class="row" class:strong={row.strong} style:top="{row.y * 100}%"></div>{/each}{/if}
			<div class="track" style:transform="translateX({(-t / span) * 100}%)">
			{#each shownBars as n (n.index)}
				<div
					class="note"
					class:soon={n.index === soon}
					style="left:{at(n.note.start)}%;width:max({barHeight}px, calc({((n.note.end - n.note.start) / span) * 100}% - 4px));height:{barHeight}px;top:calc({n.y * 100}% - {barHeight / 2}px);border-radius:{barHeight /
						2}px;{look(n)}"
				></div>
			{/each}
			{#each shownSecond as n (n.index)}
				<div
					class="note second"
					style="left:{at(n.note.start)}%;width:max({barHeight}px, calc({((n.note.end - n.note.start) / span) * 100}% - 4px));height:{barHeight}px;top:calc({n.y * 100}% - {barHeight / 2}px);border-radius:{barHeight /
						2}px;{look(n, secondColor.get(n.note))}"
				></div>
			{/each}
			</div>
			<svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
				{#each singers as s}
					{#if s.live}
						{@const own = isSecond(s)}
						{@const r = own && secondRange ? secondRange : range}
						<path
							d={path(
								traceLines(s.live.trace, own ? secondMelody : melody, t - view.before, t + view.after, r, octaveFree, keyShift, (midi) =>
									inHalf(pitchY(midi, r), !own)
								),
								W,
								H
							)}
							stroke={s.color}
						/>
					{/if}
				{/each}
			</svg>
			<div class="playhead" style:left="{head * 100}%"></div>
			{#each singers as s}
				{@const y = dotY(s)}
				{#if y !== null}<div class="dot-y" style:left="{head * 100}%" style:transform="translateY({y * 100}%)"><div class="dot" style:background={s.color} style:box-shadow="0 0 22px {s.color}"></div></div>{/if}
			{/each}
			</div>
			<!-- Where there is a row for words, it is always kept, even while no words show, so the notes never
			     move up or down (Trevor, 2026-12-07: "always reserve space beneath the notes bar for the words"). -->
			{#if wordsRow}
				<div class="strip" aria-hidden="true">
					<div class="track" style:transform="translateX({(-t / span) * 100}%)">
					{#each shownWords as w (w.key)}
						<span
							class="lw {w.state}"
							class:cut={w.room !== null}
							style:left="{at(w.at)}%"
							style:max-width={w.room !== null ? `${w.room * 100}%` : undefined}
							style:--scale={w.scale}
							dir="auto">{w.text}</span
						>
					{/each}
					</div>
				</div>
			{/if}
			<span class="tag high">{m.lane_higher()}</span>
			<span class="tag low">{m.lane_lower()}</span>
			{#if octaveFree && !strip.length}<span class="tag hint" style:left="calc({head * 100}% + 20px)">{m.lane_octave_ok()}</span>{/if}
		{:else if style === 'phrase' || style === 'words'}
			{#if phrase}
				{#each phrase.notes as n (n.index)}
					<div class="bar" class:thin={style === 'words'} style="left:{n.x * 100}%;width:{n.w * 100}%;top:calc({n.y * 100}% - {style === 'words' ? 3 : 11}px);{look(n)}"></div>
				{/each}
				{#each words as word, i}
					{@const span = phraseSpan(list[current])}
					{@const y = wordYs[i] ?? 0.5}
					<span
						class="word"
						class:big={style === 'words'}
						class:now={word.start <= t && t < word.end}
						class:done={word.end <= t}
						style:left="{((word.start - span.from) / span.span) * 100}%"
						style:top={style === 'words' ? `calc(${y * 100}% - 50px)` : `calc(${y * 100}% + 16px)`}>{word.text}</span
					>
				{/each}
				{#if style === 'words' && !words.length}<span class="tag hint" style:left="16px">{m.lane_words_unsynced()}</span>{/if}
				<div class="playhead" style:left="{phrase.playhead * 100}%"></div>
				{#each singers as s}
					{@const y = dotY(s)}
					{#if y !== null}<div class="dot-y" style:left="{phrase.playhead * 100}%" style:transform="translateY({y * 100}%)"><div class="dot" style:background={s.color} style:box-shadow="0 0 22px {s.color}"></div></div>{/if}
				{/each}
				<span class="chip plain"
					>{phrase.startsIn > 0
						? m.lane_line_of_starts({ line: current + 1, total: list.length, seconds: Math.ceil(phrase.startsIn) })
						: m.lane_line_of({ line: current + 1, total: list.length })}</span
				>
			{:else}
				<span class="empty">{m.lane_last_line()}</span>
			{/if}
		{:else if style === 'ribbon'}
			<svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
				<path class="ribbon" d={path(contourLines(melody, t - view.before, t + view.after, range, keyShift), W, H)} />
				{#each singers as s}
					{#if s.live}
						<path
							d={path(traceLines(s.live.trace, melody, t - view.before, t + view.after, range, octaveFree, keyShift), W, H)}
							stroke={s.color}
						/>
					{/if}
				{/each}
			</svg>
			<div class="playhead" style:left="{head * 100}%"></div>
			{#each singers as s}
				{@const y = dotY(s)}
				{#if y !== null}<div class="dot-y" style:left="{head * 100}%" style:transform="translateY({y * 100}%)"><div class="dot" style:background={s.color} style:box-shadow="0 0 22px {s.color}"></div></div>{/if}
			{/each}
			<span class="tag low right">{m.lane_ribbon_key()}</span>
			{#if pause}<span class="chip">{pause.startsIn > 0
					? m.lane_break_ahead({ seconds: Math.ceil(pause.startsIn), length: Math.round(pause.length) })
					: m.lane_break_now({ seconds: Math.ceil(pause.length) })}</span>{/if}
		{/if}
	</section>
	{#if (style === 'phrase' || style === 'words') && preview}
		<div class="next">
			<span>{m.lane_next_line()}</span>
			<div class="mini">
				{#each preview.notes as n (n.index)}<div style="left:{n.x * 100}%;width:{n.w * 100}%;top:{n.y * 100}%"></div>{/each}
			</div>
		</div>
	{/if}
{/if}

<style>
	.lane {
		position: relative;
		flex: none;
		/* Taller on a big screen, never so tall on a small one that the lyrics lose their room. */
		height: clamp(200px, 34vh, 380px);
		border-radius: 20px;
		background: rgba(255, 255, 255, 0.035);
		border: 1px solid var(--border);
		overflow: hidden;
	}
	.row {
		position: absolute;
		left: 0;
		right: 0;
		height: 1px;
		background: rgba(201, 188, 227, 0.06);
	}
	.row.strong {
		background: rgba(201, 188, 227, 0.16);
	}
	.field {
		position: absolute;
		inset: 0;
	}
	.lane.words .field {
		bottom: var(--strip);
	}
	.lane.words {
		--strip: clamp(40px, 5.5vh, 52px);
	}
	.lane.words .tag.low {
		bottom: calc(var(--strip) + 8px);
	}
	.note {
		position: absolute;
	}
	/* Moved as one by its transform (see `at`); its own layer, so a move needs no new paint. */
	.track {
		position: absolute;
		inset: 0;
		will-change: transform;
	}
	/* The split lane's middle, while two singers each have half. */
	.divide {
		position: absolute;
		left: 0;
		right: 0;
		top: 50%;
		height: 1px;
		background: rgba(201, 188, 227, 0.2);
	}
	/* The next note to sing, when nothing is being sung: a soft ring, no flashing. */
	.note.soon {
		box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.35);
	}
	.strip {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: var(--strip);
		border-top: 1px solid var(--border);
		overflow: hidden;
	}
	/* One row of words, in the middle of the strip (see StaffLane.svelte). */
	.lw {
		position: absolute;
		top: 50%;
		translate: 0 -50%;
		white-space: nowrap;
		font-size: calc(clamp(16px, 1.4vw, 26px) * var(--scale, 1));
		line-height: 1;
		color: var(--muted);
	}
	.lw.now {
		color: var(--text);
		font-weight: 700;
	}
	.lw.past {
		color: var(--faint);
	}
	/* A word with no room left before the next one fades out where that word starts. */
	.lw.cut {
		overflow: hidden;
		mask-image: linear-gradient(90deg, black 70%, transparent);
	}
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	svg path {
		fill: none;
		stroke-width: 4;
		stroke-linecap: round;
		stroke-linejoin: round;
		vector-effect: non-scaling-stroke;
		opacity: 0.9;
	}
	svg path.ribbon {
		stroke: var(--lane-target, rgba(255, 255, 255, 0.85));
		stroke-width: 12;
		opacity: 1;
	}
	.playhead {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 3px;
		margin-left: -1px;
		background: var(--pink);
	}
	.dot {
		position: absolute;
		width: 28px;
		height: 28px;
		margin: -14px 0 0 -13px;
		border-radius: 50%;
	}
	/* The sung pitch's dot moves up and down by a transform, which needs no new layout
	   (kit/Fill.svelte). Its box is the lane's height, so a share of it is a share of the lane. */
	.dot-y {
		position: absolute;
		top: 0;
		width: 0;
		height: 100%;
		transition: transform 0.08s linear;
	}
	.tag {
		position: absolute;
		font-size: 15px;
		color: var(--muted);
	}
	.tag.high {
		left: 16px;
		top: 12px;
	}
	.tag.low {
		left: 16px;
		bottom: 12px;
	}
	.tag.right {
		left: auto;
		right: 18px;
	}
	.tag.hint {
		bottom: 12px;
	}
	.chip {
		position: absolute;
		right: 18px;
		top: 12px;
		padding: 4px 12px;
		border-radius: var(--radius-pill);
		background: var(--warn-bg);
		color: var(--gold);
		font-size: 15px;
		font-weight: 700;
	}
	.chip.plain {
		background: transparent;
		color: var(--muted);
		font-weight: 400;
	}
	.bar {
		position: absolute;
		height: 22px;
		border-radius: 11px;
	}
	.bar.thin {
		height: 6px;
		border-radius: 3px;
	}
	.word {
		position: absolute;
		font-size: 22px;
		white-space: nowrap;
		color: var(--text);
	}
	.word.done {
		color: var(--blue);
	}
	.word.big {
		font-family: var(--font-display);
		font-size: 40px;
		font-weight: 700;
		line-height: 1;
	}
	.word.big.now {
		font-size: 50px;
	}
	.empty {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		color: var(--faint);
		font-size: 20px;
	}
	.next {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
	}
	.next span {
		text-transform: uppercase;
		font-size: 16px;
		letter-spacing: 0.14em;
		color: var(--faint);
		font-weight: 700;
	}
	.mini {
		position: relative;
		width: 60%;
		height: 46px;
	}
	.mini div {
		position: absolute;
		height: 8px;
		margin-top: -4px;
		border-radius: 4px;
		background: rgba(201, 188, 227, 0.45);
	}
	.meter {
		width: 150px;
		height: 100%;
		min-height: 300px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		font-size: 15px;
		color: var(--muted);
	}
	.tube {
		position: relative;
		flex: 1;
		width: 64px;
		border-radius: 32px;
		background: var(--surface);
		border: 1px solid var(--border);
	}
	.zone {
		position: absolute;
		left: 6px;
		right: 6px;
		top: 50%;
		transform: translateY(-50%);
		min-height: 24px;
		border-radius: 22px;
		background: rgba(123, 255, 176, 0.18);
		border: 1px solid var(--good);
	}
	/* As .dot-y: the ball moves up and down the tube by a transform. */
	.ball-y {
		position: absolute;
		left: 50%;
		top: 0;
		width: 0;
		height: 100%;
		transition: transform 0.08s linear;
	}
	.ball {
		position: absolute;
		width: 36px;
		height: 36px;
		margin: -18px 0 0 -18px;
		border-radius: 50%;
	}
	.meter strong {
		font-size: 18px;
		color: var(--text);
	}
	.meter strong.good {
		color: var(--good);
	}
</style>
