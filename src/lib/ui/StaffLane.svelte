<script lang="ts">
	// The notes lane on a music staff (Trevor, 2026-12-05: "could we just integrate music lines?";
	// look A, bars on the staff, and colours in place of sharp and flat signs, both picked by Trevor
	// on 2026-12-05). Bar length is how long to hold; the line or space is the note; gold is raised
	// a half step from the song's key and violet lowered, so notes in the key stay plain (2026-12-06). Positions come from src/lib/core/singing/staff.ts and the note
	// looks (sung, missed) from src/lib/core/singing/lane.ts; this only draws them.
	import '@fontsource/noto-music/music-400.css';
	import { m } from '#lib/paraglide/messages.js';
	import type { SingerLive } from '#lib/client/room.svelte.ts';
	import { barsLayout, foldToward, laneHasWords, laneViewFor, laneWords, playheadX, traceLines, type LaneWord, type NoteLook, type Polyline } from '#lib/core/singing/lane.ts';
	import { keeper } from '#lib/core/stage/steady.ts';
	import { clefFor, legato, songKey, staffLayout, staffView, stepAt, STAFF_LINES, type StaffNote } from '#lib/core/singing/staff.ts';
	import { notePitch, type Melody } from '#lib/core/singing/melody.ts';
	import { noteAt } from '#lib/core/singing/scoring.ts';
	import type { TimedLyrics } from '#lib/core/ports.ts';
	import { melodyFor, type TwoVoices } from '#lib/core/singing/two-voices.ts';

	interface Singer {
		name: string;
		color: string;
		live?: SingerLive;
	}

	let {
		melody,
		t,
		singers,
		keyShift = 0,
		octaveFree = true,
		lyrics = null,
		downbeats = [],
		soon = -1,
		voices = [],
		scale = 1
	}: {
		melody: Melody;
		/** Song time in seconds. */
		t: number;
		singers: Singer[];
		keyShift?: number;
		octaveFree?: boolean;
		lyrics?: TimedLyrics | null;
		/** Bar starts in seconds, for bar lines. */
		downbeats?: readonly number[];
		/** The next note to start while nothing is sung, by index, drawn with a ring; -1 for none. */
		soon?: number;
		/** Where two singers sing at once: the second note track and each track's colour (singing/two-voices.ts). */
		voices?: readonly TwoVoices[];
		/** How much smaller than its own pixels the lane is drawn (NotesLane.svelte). */
		scale?: number;
	} = $props();

	/** The second track in the key being played, with each note's colour, in song order. */
	const second = $derived(
		voices
			.flatMap((v) => v.second.map((n) => ({ note: keyShift ? { ...n, midi: n.midi + keyShift } : n, color: v.other })))
			.sort((a, b) => a.note.start - b.note.start)
	);
	const voiceAt = (time: number) => voices.find((v) => time >= v.span.start && time < v.span.end);
	/** Each singer's own notes: the second track's in place of the lead's where they sing it. */
	const own = $derived(new Map(singers.map((s) => [s.color, voices.length ? melodyFor(melody, voices, s.color) : melody] as const)));

	let width = $state(0);
	let height = $state(0);
	const view = $derived(laneViewFor(width * scale));
	/** The song's notes in the key being played. */
	const notes = $derived(keyShift ? melody.notes.map((n) => ({ ...n, midi: n.midi + keyShift })) : melody.notes);
	const key = $derived(songKey(notes));
	const clef = $derived(clefFor(notes));
	const range = $derived(staffView(second.length ? [...notes, ...second.map((x) => x.note)] : notes, key, clef));
	/** A narrow lane has no row for words: the lyrics below it show them (Trevor approved, 2026-12-11). */
	const wordsRow = $derived(laneHasWords(width * scale));
	// Worked out every frame: kept as the same object while nothing in it changes (core/stage/steady.ts).
	const keepStrip = keeper<ReturnType<typeof laneWords>>();
	const keepLooks = keeper<Map<number, { look: NoteLook; share: number }>>();
	const strip = $derived(keepStrip(lyrics && wordsRow ? laneWords(lyrics, t, width > 0 ? 13 / width : 0.012, view) : []));
	const stripH = $derived(wordsRow ? Math.min(52, Math.max(40, (height || 320) * 0.14)) : 0);
	/** Where there is a row for words, it is always kept, even while no words show, so the staff never
	 * moves up or down (Trevor, 2026-12-07: "always reserve space beneath the notes bar for the words"). */
	const fieldH = $derived(Math.max(120, (height || 320) - stripH));
	/** One step: as big as the height allows, but at most a 36th of the width, so a narrow screen keeps room for notes. */
	const stepPx = $derived(Math.min(fieldH / (range.high - range.low + 2), Math.max(6, (width || 1200) / 36)));
	/** Space left over when the width sets the size, split above and below the staff. */
	const top = $derived(Math.max(0, (fieldH - stepPx * (range.high - range.low + 2)) / 2));
	const y = (step: number) => top + (range.high + 1 - step) * stepPx;
	const gutter = $derived(Math.max(40, stepPx * 6.6));
	/** Short gaps closed for drawing, worked out once per song rather than every frame. */
	const drawn = $derived(legato(notes));
	const layout = $derived(staffLayout(drawn, t, t - view.before, t + view.after, key, clef, downbeats, range));
	const head = $derived(playheadX(view));
	const secondLayout = $derived(
		second.length ? staffLayout(second.map((x) => x.note), t, t - view.before, t + view.after, key, clef, [], range).notes : []
	);

	/** Note colours come from the first singer being scored; the others show as their own lines. */
	const lead = $derived(singers.find((s) => s.live) ?? singers[0]);
	const leadColor = $derived(lead?.color ?? 'var(--blue)');
	/** How each note looks (sung, missed), by index, from the bars lane's rules. */
	const looks = $derived(
		keepLooks(new Map(barsLayout(melody, t, { low: 0, high: 1 }, lead?.live?.shares ?? new Map(), keyShift, view).map((n) => [n.index, { look: n.look, share: n.share }] as const)))
	);

	/** Height of a sung pitch (A = 440 Hz) on the staff, as a share of the field. */
	function share(midi: number): number {
		return y(stepAt(midi - melody.tuningCents / 100, key, clef)) / fieldH;
	}
	/** The singer's dot: their latest pitch at the playhead, folded toward the note being sung. */
	function dotY(s: Singer): number | null {
		const midi = s.live?.midi;
		if (midi === null || midi === undefined) return null;
		const mel = own.get(s.color) ?? melody;
		const i = noteAt(mel.notes, t);
		const target = i >= 0 ? notePitch(mel, mel.notes[i], keyShift) : null;
		return share(octaveFree && target !== null ? foldToward(midi, target) : midi) * fieldH;
	}
	function path(lines: Polyline[]): string {
		const w = width - gutter;
		return lines.map((line) => 'M' + line.map(([x, v]) => `${(gutter + x * w).toFixed(1)} ${(v * fieldH).toFixed(1)}`).join(' L')).join(' ');
	}

	/**
	 * The notes, bar lines and words sit on a track, each at its own place in song seconds, and the
	 * track moves left as the song plays: one transform a frame, which the browser moves without
	 * laying out or painting the notes again. Placed one by one every frame, each note was a new
	 * style and a new paint, about 15% of a 4x slowed processor's main thread (thread "Cut Soundstage
	 * CPU use per frame", 2026-12-14). The places are the same as before: song second `s` shows at
	 * `gutter + (s - (t - view.before)) * pps`.
	 */
	const pps = $derived((width - gutter) / (view.before + view.after));
	/** Where song second `s` sits on the track. */
	function at(s: number): number {
		return gutter + (s + view.before) * pps;
	}
	/** The notes in view without their places on screen, which change every frame; kept while the same (core/stage/steady.ts). */
	const keepNotes = keeper<Omit<StaffNote, 'x' | 'w'>[]>();
	const keepSecond = keeper<Omit<StaffNote, 'x' | 'w'>[]>();
	const keepBars = keeper<number[]>();
	const keepWords = keeper<Omit<LaneWord, 'x'>[]>();
	const unplaced = (list: readonly StaffNote[]) =>
		list.map((n) => ({ index: n.index, step: n.step, accidental: n.accidental, offKey: n.offKey, ledgers: n.ledgers, slide: n.slide, state: n.state }));
	const shownNotes = $derived(keepNotes(unplaced(layout.notes)));
	const shownSecond = $derived(keepSecond(unplaced(secondLayout)));
	const shownBars = $derived(keepBars(downbeats.filter((d) => d >= t - view.before && d <= t + view.after)));
	const shownWords = $derived(keepWords(strip.map((w) => ({ key: w.key, text: w.text, at: w.at, scale: w.scale, room: w.room, state: w.state }))));
	function px(n: { index: number }): number {
		return at(drawn[n.index].start);
	}
	function pw(n: { index: number }): number {
		return (drawn[n.index].end - drawn[n.index].start) * pps;
	}
	function px2(n: { index: number }): number {
		return at(second[n.index].note.start);
	}
	function pw2(n: { index: number }): number {
		return (second[n.index].note.end - second[n.index].note.start) * pps;
	}
	/** Raised (up) or lowered (down) from the song's key; notes in the key stay plain (Trevor, 2026-12-06). */
	function tint(n: Pick<StaffNote, 'offKey'>): string {
		return n.offKey > 0 ? 'up' : n.offKey < 0 ? 'down' : '';
	}
	function look(n: Pick<StaffNote, 'index' | 'state'>): NoteLook {
		return looks.get(n.index)?.look ?? n.state;
	}
	/** The sung share of a note, filled in the singer's colour from the left. */
	function fill(n: Pick<StaffNote, 'index'>): string | undefined {
		const l = looks.get(n.index);
		if (!l || (l.look !== 'now' && l.look !== 'part')) return undefined;
		const p = Math.round(Math.min(1, l.share) * 100);
		return `linear-gradient(90deg, ${leadColor} 0 ${p}%, var(--bar) ${p}%)`;
	}
	/**
	 * Where two singers sing at once, a ring in the colour of the singer a note belongs to. On the
	 * staff the fill already says raised or lowered, so the singer's colour goes around the note.
	 */
	function ring(color: string | undefined, state: string): string | undefined {
		if (!color) return undefined;
		return `3px solid ${state === 'past' ? `color-mix(in srgb, ${color} 45%, transparent)` : color}`;
	}
	function leadRing(n: Pick<StaffNote, 'index' | 'slide' | 'state'>): string | undefined {
		return n.slide ? undefined : ring(voiceAt((notes[n.index].start + notes[n.index].end) / 2)?.lead, n.state);
	}
</script>

<section
	class="staff"
	aria-label={m.lane_label()}
	bind:clientWidth={width}
	bind:clientHeight={height}
	style:--lead={leadColor}
	style:--strip="{stripH}px"
	style:--dot="{Math.max(16, Math.min(28, stepPx * 2.2))}px"
>
	<div class="field" style:height="{fieldH}px">
		{#each STAFF_LINES as s}<div class="line" style:top="{y(s)}px"></div>{/each}
		<div class="track" style:transform="translateX({-t * pps}px)">
		{#each shownBars as d (d)}<div class="bar-line" style:left="{at(d)}px" style:top="{y(10)}px" style:height="{y(2) - y(10)}px"></div>{/each}
		{#each shownNotes as n (n.index)}
			{#each n.ledgers as l}<div class="ledger" style:left="{px(n) - 8}px" style:width="{Math.max(pw(n), stepPx * 2) + 16}px" style:top="{y(l)}px"></div>{/each}
			<div
				class="note {look(n)} {tint(n)}"
				class:slide={n.slide}
				class:soon={n.index === soon}
				style:left="{px(n) + 1}px"
				style:width="{Math.max(n.slide ? 4 : stepPx * 1.6, pw(n) - 3)}px"
				style:top="{y(n.step) - (n.slide ? 2 : stepPx * 0.85)}px"
				style:height="{n.slide ? 4 : stepPx * 1.7}px"
				style:background={n.slide ? undefined : fill(n)}
				style:outline={leadRing(n)}
			></div>
		{/each}
		{#each shownSecond as n (n.index)}
			{#each n.ledgers as l}<div class="ledger" style:left="{px2(n) - 8}px" style:width="{Math.max(pw2(n), stepPx * 2) + 16}px" style:top="{y(l)}px"></div>{/each}
			<div
				class="note second {n.state} {tint(n)}"
				class:slide={n.slide}
				style:left="{px2(n) + 1}px"
				style:width="{Math.max(n.slide ? 4 : stepPx * 1.6, pw2(n) - 3)}px"
				style:top="{y(n.step) - (n.slide ? 2 : stepPx * 0.85)}px"
				style:height="{n.slide ? 4 : stepPx * 1.7}px"
				style:outline={n.slide ? undefined : ring(second[n.index].color, n.state)}
			></div>
		{/each}
		</div>
		<svg aria-hidden="true">
			{#each singers as s}
				{#if s.live}
					<path d={path(traceLines(s.live.trace, own.get(s.color) ?? melody, t - view.before, t + view.after, { low: 0, high: 1 }, octaveFree, keyShift, share))} stroke={s.color} />
				{/if}
			{/each}
		</svg>
		<div class="playhead" style:left="{gutter + head * (width - gutter)}px"></div>
		{#each singers as s}
			{@const dy = dotY(s)}
			{#if dy !== null}<div class="dot-y" style:left="{gutter + head * (width - gutter)}px" style:transform="translateY({dy}px)"><div class="dot" style:background={s.color} style:box-shadow="0 0 22px {s.color}"></div></div>{/if}
		{/each}
		<div class="gutter" style:width="{gutter}px">
			{#each STAFF_LINES as s}<div class="line" style:top="{y(s)}px"></div>{/each}
			<span class="clef" aria-hidden="true" style:font-size="{stepPx * 7.6}px" style:top="{y(4) - stepPx * 5.4}px" style:left="{stepPx * 0.6}px">{'\u{1D11E}'}</span>
			{#if clef === 'treble8'}<span class="eight" aria-hidden="true" style:font-size="{stepPx * 1.8}px" style:top="{y(-1)}px" style:left="{stepPx * 2.2}px">8</span>{/if}
		</div>
	</div>
	{#if wordsRow}
		<div class="strip" aria-hidden="true">
			<div class="track" style:transform="translateX({-t * pps}px)">
			{#each shownWords as w (w.key)}
				<span
					class="lw {w.state}"
					class:cut={w.room !== null}
					style:left="{at(w.at)}px"
					style:max-width={w.room !== null ? `${w.room * (width - gutter)}px` : undefined}
					style:--scale={w.scale}
					dir="auto">{w.text}</span
				>
			{/each}
			</div>
		</div>
	{/if}
</section>

<style>
	.staff {
		position: relative;
		flex: none;
		/* Taller on a big screen, never so tall on a small one that the lyrics lose their room. */
		height: clamp(220px, 36vh, 400px);
		border-radius: 20px;
		background: color-mix(in srgb, var(--text) 3.5%, transparent);
		border: 1px solid var(--border);
		overflow: hidden;
		--staff-line: color-mix(in srgb, var(--muted) 42%, transparent);
		--bar: var(--text);
	}
	@media (max-width: 720px) {
		.staff {
			height: clamp(200px, 30vh, 300px);
		}
	}
	.field {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
	}
	.line {
		position: absolute;
		left: 0;
		right: 0;
		height: 2px;
		margin-top: -1px;
		background: var(--staff-line);
	}
	/* Moved as one by its transform (see `at`); its own layer, so a move needs no new paint. */
	.track {
		position: absolute;
		inset: 0;
		will-change: transform;
	}
	.bar-line {
		position: absolute;
		width: 2px;
		background: var(--staff-line);
	}
	.ledger {
		position: absolute;
		height: 2px;
		margin-top: -1px;
		background: color-mix(in srgb, var(--muted) 60%, transparent);
	}
	.note {
		position: absolute;
		border-radius: 999px;
		background: var(--bar);
		/* A singer's ring, where two sing at once, sits just outside the note so the fill keeps its raised or lowered colour. */
		outline-offset: 1px;
	}
	.note.up {
		--bar: var(--gold);
	}
	.note.down {
		--bar: var(--violet);
	}
	.note.hit {
		background: var(--lead);
		box-shadow: 0 0 14px var(--lead);
	}
	.note.now {
		box-shadow: 0 0 14px var(--lead);
	}
	.note.miss {
		background: color-mix(in srgb, var(--muted) 28%, transparent);
	}
	.note.past {
		background: color-mix(in srgb, var(--muted) 40%, transparent);
	}

	/* A quick slide into or between notes: a thin line, so it does not read as a note. */
	.note.slide {
		background: color-mix(in srgb, var(--text) 45%, transparent);
		box-shadow: none;
	}
	.note.slide.past,
	.note.slide.miss,
	.note.slide.hit {
		background: color-mix(in srgb, var(--muted) 25%, transparent);
	}
	/* The next note to sing, when nothing is being sung: a soft ring, no flashing. */
	.note.soon {
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--text) 35%, transparent);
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
		opacity: 0.9;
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
		width: var(--dot);
		height: var(--dot);
		margin: calc(var(--dot) / -2) 0 0 calc(var(--dot) / -2);
		border-radius: 50%;
	}
	/* The sung pitch's dot moves up and down by a transform, which needs no new layout (kit/Fill.svelte). */
	.dot-y {
		position: absolute;
		top: 0;
		width: 0;
		height: 0;
		transition: transform 0.08s linear;
	}
	.gutter {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		background: var(--bg);
		border-right: 1px solid var(--border);
	}
	.clef,
	.eight {
		position: absolute;
		line-height: 1;
		color: var(--text);
	}
	.clef {
		font-family: 'Noto Music', serif;
	}
	.eight {
		font-family: var(--font-body);
		font-weight: 700;
		color: var(--muted);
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
	/* One row of words, in the middle of the strip: a word never moves to another row (Trevor,
	   2026-12-06: the up and down felt strange). */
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
</style>
