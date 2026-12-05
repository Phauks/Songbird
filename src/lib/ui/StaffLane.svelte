<script lang="ts">
	// The notes lane on a music staff (Trevor, 2026-12-05: "could we just integrate music lines?").
	// Two looks: 'bars' keeps the lane's bars (length = how long to hold) on the staff's lines and
	// spaces; 'notes' draws note heads and stems like sheet music, with a thin hold line. Positions
	// come from src/lib/core/singing/staff.ts; this only draws them.
	import '@fontsource/noto-music/music-400.css';
	import { laneViewFor, laneWords, playheadX } from '#lib/core/singing/lane.ts';
	import { clefFor, legato, songKey, staffLayout, staffView, STAFF_LINES, type StaffNote } from '#lib/core/singing/staff.ts';
	import type { MelodyNote } from '#lib/core/singing/melody.ts';
	import type { TimedLyrics } from '#lib/core/ports.ts';

	let {
		notes,
		t,
		mode = 'bars',
		lyrics = null,
		downbeats = [],
		beat = 0.6,
		color = '#49b6ff',
		label = 'Notes',
		signs = 'signs'
	}: {
		notes: MelodyNote[];
		t: number;
		mode?: 'bars' | 'notes';
		lyrics?: TimedLyrics | null;
		downbeats?: number[];
		/** Seconds per beat, for hollow note heads on notes of two beats or more. */
		beat?: number;
		color?: string;
		label?: string;
		/** 'signs': sharp and flat signs. 'colours': raised and lowered notes coloured, no signs, key signature kept. 'all': coloured by the note itself, no key signature. */
		signs?: 'signs' | 'colours' | 'all';
	} = $props();

	let width = $state(0);
	let height = $state(0);
	const view = $derived(laneViewFor(width));
	const key = $derived(songKey(notes));
	const clef = $derived(clefFor(notes));
	const range = $derived(staffView(notes, key, clef));
	const gutter = $derived(Math.max(40, stepPx * 5.6 + (signs === 'all' ? 0 : Math.abs(key.fifths)) * stepPx * 1.3 + stepPx));
	const strip = $derived(lyrics ? laneWords(lyrics, t, width > 0 ? 13 / width : 0.012, view) : []);
	const fieldH = $derived(Math.max(120, (height || 320) - (strip.length ? 56 : 0)));
	/** Size of one step: as big as the height allows, but no more than a 36th of the width, so a narrow screen keeps room for notes. */
	const stepPx = $derived(Math.min(fieldH / (range.high - range.low + 2), Math.max(6, (width || 1200) / 36)));
	/** Space left over when the width sets the size, split above and below the staff. */
	const top = $derived(Math.max(0, (fieldH - stepPx * (range.high - range.low + 2)) / 2));
	const y = (step: number) => top + (range.high + 1 - step) * stepPx;
	const drawn = $derived(legato(notes));
	const layout = $derived(staffLayout(drawn, t, t - view.before, t + view.after, key, clef, downbeats, range));
	const head = $derived(playheadX(view));

	/** Sharps and flats of the key signature, at their usual treble staff places. */
	const SHARP_STEPS = [10, 7, 11, 8, 5, 9, 6];
	const FLAT_STEPS = [6, 9, 5, 8, 4, 7, 3];
	const sig = $derived(
		key.fifths > 0
			? SHARP_STEPS.slice(0, key.fifths).map((s) => ({ s, g: '♯' }))
			: FLAT_STEPS.slice(0, -key.fifths).map((s) => ({ s, g: '♭' }))
	);

	const ACC = { sharp: '♯', flat: '♭', natural: '♮' } as const;
	/** Raised (up) or lowered (down) for the colour looks. */
	function tint(n: StaffNote): '' | 'up' | 'down' {
		if (signs === 'signs') return '';
		const dir = signs === 'all' ? n.alter : n.accidental === 'sharp' ? 1 : n.accidental === 'flat' ? -1 : n.accidental === 'natural' ? -Math.sign(key.fifths) : 0;
		return dir > 0 ? 'up' : dir < 0 ? 'down' : '';
	}
	function px(n: StaffNote): number {
		return gutter + n.x * (width - gutter);
	}
	function pw(n: StaffNote): number {
		return n.w * (width - gutter);
	}
</script>

<section class="staff" class:words={strip.length > 0} aria-label={label} bind:clientWidth={width} bind:clientHeight={height} style:--note={color}>
	<div class="field" style:height="{fieldH}px">
		{#each STAFF_LINES as s}<div class="line" style:top="{y(s)}px"></div>{/each}
		{#each layout.bars as b}<div class="bar" style:left="{gutter + b * (width - gutter)}px" style:top="{y(10)}px" style:height="{y(2) - y(10)}px"></div>{/each}
		{#each layout.notes as n (n.index)}
			{#each n.ledgers as l}<div class="ledger" style:left="{px(n) - 8}px" style:width="{mode === 'notes' ? stepPx * 3.2 : Math.max(pw(n), stepPx * 2) + 16}px" style:top="{y(l)}px"></div>{/each}
			{#if signs === 'signs' && n.accidental && !n.slide}<span class="acc {n.state}" style:left="{px(n) - stepPx * 1.9}px" style:top="{y(n.step) - stepPx * 2.2}px" style:font-size="{stepPx * 3}px">{ACC[n.accidental]}</span>{/if}
			{#if mode === 'bars'}
				<div
					class="nb {n.state} {n.slide ? '' : tint(n)}"
					class:slide={n.slide}
					style:left="{px(n) + 1}px"
					style:width="{Math.max(n.slide ? 4 : stepPx * 1.6, pw(n) - 3)}px"
					style:top="{y(n.step) - (n.slide ? 2 : stepPx * 0.85)}px"
					style:height="{n.slide ? 4 : stepPx * 1.7}px"
				></div>
			{:else if !n.slide}
				{@const hollow = n.w * (view.before + view.after) >= beat * 1.9}
				{@const up = n.step < 6}
				<div class="hold {n.state}" style:left="{px(n)}px" style:width="{Math.max(0, pw(n) - 4)}px" style:top="{y(n.step) - 1.5}px"></div>
				<div class="nh {n.state}" class:hollow style:left="{px(n)}px" style:top="{y(n.step) - stepPx * 0.95}px" style:width="{stepPx * 2.6}px" style:height="{stepPx * 1.9}px"></div>
				<div
					class="stem {n.state}"
					style:left="{px(n) + (up ? stepPx * 2.6 - 2.5 : 0)}px"
					style:top="{up ? y(n.step + 6.5) : y(n.step)}px"
					style:height="{stepPx * 6.5}px"
				></div>
			{/if}
		{/each}
		<div class="playhead" style:left="{gutter + head * (width - gutter)}px"></div>
		<div class="gutter" style:width="{gutter}px">
			{#each STAFF_LINES as s}<div class="line" style:top="{y(s)}px"></div>{/each}
			<span class="clef" style:font-size="{stepPx * 7.6}px" style:top="{y(4) - stepPx * 5.4}px" style:left="{stepPx * 0.6}px">{'\u{1D11E}'}</span>
			{#if clef === 'treble8'}<span class="eight" style:font-size="{stepPx * 1.8}px" style:top="{y(-1)}px" style:left="{stepPx * 2.2}px">8</span>{/if}
			{#each signs === 'all' ? [] : sig as k, i}<span class="acc key" style:left="{stepPx * 5.6 + i * stepPx * 1.3}px" style:top="{y(k.s) - stepPx * 2.2}px" style:font-size="{stepPx * 3}px">{k.g}</span>{/each}
		</div>
	</div>
	{#if strip.length}
		<div class="strip" aria-hidden="true">
			{#each strip as w, i (i + w.text + w.x)}
				<span class="lw {w.state}" class:second={w.row === 1} style:left="{gutter + w.x * (width - gutter)}px" dir="auto">{w.text}</span>
			{/each}
		</div>
	{/if}
</section>

<style>
	.staff {
		position: relative;
		flex: none;
		height: clamp(240px, 38vh, 420px);
		border-radius: 20px;
		background: rgba(255, 255, 255, 0.035);
		border: 1px solid var(--border);
		overflow: hidden;
	}
	@media (max-width: 720px) {
		.staff {
			height: clamp(220px, 32vh, 300px);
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
		background: rgba(201, 188, 227, 0.42);
	}
	.bar {
		position: absolute;
		width: 2px;
		background: rgba(201, 188, 227, 0.42);
	}
	.ledger {
		position: absolute;
		height: 2px;
		margin-top: -1px;
		background: rgba(201, 188, 227, 0.6);
	}
	.nb {
		position: absolute;
		border-radius: 999px;
		background: var(--text);
	}
	.nb.now {
		background: var(--note);
		box-shadow: 0 0 14px var(--note);
	}
	.nb.past {
		background: rgba(201, 188, 227, 0.4);
	}
	.nb.next.up {
		background: var(--gold);
	}
	.nb.next.down {
		background: var(--violet);
	}
	.nb.now.up {
		box-shadow: 0 0 14px var(--note), inset 0 0 0 4px var(--gold);
	}
	.nb.now.down {
		box-shadow: 0 0 14px var(--note), inset 0 0 0 4px var(--violet);
	}
	.nb.slide {
		background: rgba(255, 255, 255, 0.45);
	}
	.nb.slide.past {
		background: rgba(201, 188, 227, 0.25);
	}
	.nh {
		position: absolute;
		border-radius: 50%;
		background: var(--text);
		transform: rotate(-20deg);
	}
	.nh.hollow {
		background: transparent;
		border: 3px solid var(--text);
		box-sizing: border-box;
	}
	.nh.now {
		background: var(--note);
		border-color: var(--note);
	}
	.nh.past {
		background: rgba(201, 188, 227, 0.4);
		border-color: rgba(201, 188, 227, 0.4);
	}
	.nh.hollow.now,
	.nh.hollow.past {
		background: transparent;
	}
	.stem {
		position: absolute;
		width: 2.5px;
		background: var(--text);
	}
	.stem.now {
		background: var(--note);
	}
	.stem.past {
		background: rgba(201, 188, 227, 0.4);
	}
	.hold {
		position: absolute;
		height: 3px;
		border-radius: 2px;
		background: rgba(255, 255, 255, 0.22);
	}
	.hold.now {
		background: var(--note);
		opacity: 0.6;
	}
	.acc,
	.clef,
	.eight {
		position: absolute;
		font-family: 'Noto Music', serif;
		line-height: 1;
		color: var(--text);
	}
	.acc.past {
		color: rgba(201, 188, 227, 0.4);
	}
	.eight {
		font-family: var(--font-body, sans-serif);
		font-weight: 700;
		color: var(--muted);
	}
	.gutter {
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		background: var(--bg);
		border-right: 1px solid var(--border);
	}
	.playhead {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 3px;
		margin-left: -1px;
		background: var(--pink);
	}
	.strip {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 56px;
		border-top: 1px solid var(--border);
		overflow: hidden;
	}
	.lw {
		position: absolute;
		top: 12%;
		white-space: nowrap;
		font-size: clamp(16px, 1.4vw, 26px);
		line-height: 1;
		color: var(--muted);
	}
	.lw.second {
		top: 54%;
	}
	.lw.now {
		color: var(--text);
		font-weight: 700;
	}
	.lw.past {
		color: var(--faint);
	}
</style>
