<script lang="ts">
	// The lyric lines on the stage, drawn with the host's reading settings (approved "Lyrics and
	// reading" mockup, 2026-12-03): size, lines, highlight, colours, backdrop, motion and
	// romanization. Timing comes from the song's timed lyrics (lyricWindow in look.ts).
	import { lyricLineScale, lyricLineSize, LYRIC_SIZES, type Backdrop, type Palette, type Romanization, type ShownLine } from '#lib/core/stage/look.ts';
	import type { DisplaySettings } from '#lib/core/room/queue.ts';
	import { untrack, type Snippet } from 'svelte';
	import { fade } from 'svelte/transition';
	import { GLIDE_EASING, GLIDE_MS, glideStep } from '#lib/core/stage/glide.ts';
	import type { LineTag } from './parts-format.ts';

	let {
		lines,
		size,
		font,
		highlight,
		palette,
		singerColor,
		backdrop,
		romanization,
		reduced,
		tags,
		sides = false,
		heads = [],
		cue,
		waiting = false,
		boxHeight = 0,
		songPx,
		wide
	}: {
		lines: ShownLine[];
		size: DisplaySettings['size'];
		font: DisplaySettings['font'];
		highlight: DisplaySettings['highlight'];
		palette: Palette;
		/** The colour of whoever sings this line, used when the scheme keeps singer colours. */
		singerColor: string;
		backdrop: Backdrop;
		romanization: Romanization;
		reduced: boolean;
		/** Duets and groups: who sings each line, by line index (approved duet mockups, 2026-12-03). */
		tags?: ReadonlyMap<number, LineTag>;
		/** Two singers: each line sits on its singer's side, everyone lines in the middle (mockup B). */
		sides?: boolean;
		/** With sides: the two singers, named over their side. */
		heads?: readonly { name: string; color: string }[];
		/** The break line (LyricsCue.svelte), drawn in the current line's place
		 * while `waiting` (approved mockup "I · Cue in the middle", 2026-12-06). */
		cue?: Snippet;
		/** A cue shows: no line is current, and the lines marked `next` wait below it. */
		waiting?: boolean;
		/** The box's height for the whole song, in stage pixels (lyricsBoxHeight in look.ts). */
		boxHeight?: number;
		/** The text size for this song, in stage pixels, when the chosen one does not fit the room (lyricSizeFor in look.ts). */
		songPx?: number;
		/** The width the words have, in stage pixels (lyricTextWidth in look.ts); a wide stage's when not given. */
		wide?: number;
	} = $props();

	const sung = $derived(palette.sung ?? singerColor);
	/** In a duet each singer's words light in their own colour; everyone lines keep the scheme's. */
	function litColor(tag: LineTag | undefined, word: number): string {
		if (!tag) return sung;
		const own = tag.wordColors ? tag.wordColors[word] : tag.everyone ? null : tag.color;
		return own ?? palette.sung ?? EVERYONE;
	}
	const EVERYONE = '#f6f0ff';
	const px = $derived(songPx ?? LYRIC_SIZES[size]);

	/** Words wipe from left to right as they are sung (the default highlight). */
	const wiping = $derived(highlight === 'wipe' && !reduced);

	/**
	 * How a word looks for its progress, under the chosen highlight, in the colour of whoever sings it.
	 * A wiping word is always drawn the same way, a sung part and an unsung part, on every line:
	 * only how far the wipe has got and the two colours change. Switching between plain colour and
	 * the wipe made each word vanish and fade back in once it was sung (Trevor, 2026-12-07: "after
	 * each word finishes glowing, it flashes"). The colours fade when a line becomes current or is
	 * done (`.word.wipe` below).
	 */
	function wordStyle(progress: number, sung: string, current: boolean): string {
		if (wiping) {
			const at = (progress * 100).toFixed(1);
			return current ? `--lit: ${sung}; --dim: ${palette.unsung}; --at: ${at}%;` : `--lit: ${palette.next}; --dim: ${palette.next}; --at: ${at}%;`;
		}
		if (!current) return '';
		const lit = highlight === 'ball' ? progress >= 1 : progress > 0;
		return `color: ${lit ? sung : palette.unsung};`;
	}

	const fontStack = $derived(`'${font}', system-ui, sans-serif`);

	/** How far the line leaving and the line coming in move at the latest change (glideStep): as far
	 * as the lines that stay, so the column moves as one ("Even glide", Trevor, 2026-12-13, in
	 * core/stage/glide.ts). Set before their transitions start (see `leave`). */
	let step = 24;

	/** Lines sung at the same time (approved mockup "Two singers at once", 2026-12-06) are shown as one group. */
	const groups = $derived(
		lines.reduce<ShownLine[][]>((out, line) => {
			if (line.together && out.length) out[out.length - 1].push(line);
			else out.push([line]);
			return out;
		}, [])
	);
	/** The groups in order, with the cue in the current line's place while one shows. */
	const items = $derived.by(() => {
		const out: { key: number; group: ShownLine[] | null }[] = groups.map((group) => ({ key: group[0].index, group }));
		if (waiting && cue) {
			const at = out.findIndex((item) => item.group?.[0].next);
			out.splice(at === -1 ? out.length : at, 0, { key: -1, group: null });
		}
		return out;
	});
	type Item = (typeof items)[number];
	/**
	 * The rows by key. The words' progress changes every frame, but the rows only change when a line
	 * comes, goes or becomes current, so the list below is only laid out again then. Laid out every
	 * frame, each glide was stopped on the next frame and lines jumped to their places.
	 */
	const order = $derived(items.map((item) => `${item.key}${item.group?.[0].current ? '*' : ''}`).join(' '));
	const rows = $derived(order ? order.split(' ').map((row) => parseInt(row, 10)) : []);
	/** The latest of each row, kept for a row that is leaving so it still shows while it fades. */
	const kept = new Map<number, Item>();
	function itemOf(key: number): Item {
		const item = items.find((one) => one.key === key);
		if (item) kept.set(key, item);
		return item ?? kept.get(key) ?? { key, group: null };
	}

	/** A line's side in the two-sides view. */
	function sideOf(line: ShownLine): LineTag['side'] {
		const tag = tags?.get(line.index);
		return sides && tag ? tag.side : 'middle';
	}

	let box = $state<HTMLDivElement>();
	/** Each row's place before the latest change: on screen (`seen`) and in the box (`place`). */
	const before = new WeakMap<Element, { seen: DOMRect; scale: number; place: { top: number; left: number; width: string } }>();
	/** The glide each row is on, if any. */
	const gliding = new WeakMap<Element, Animation>();
	/**
	 * How much smaller than its layout a row is drawn (lyricLineScale): 1 for the current row and the
	 * cue. Every line is laid out once, at its size as the current line, and the rows around the
	 * current one are that same layout drawn smaller, so a line's words stay on the same rows when
	 * it becomes current (Trevor, 2026-12-09: "no reflow between active and inactive").
	 */
	function scaleOf(row: HTMLElement): number {
		return Number(row.dataset.scale) || 1;
	}
	/** The height a row takes: its lines' layout height times the row's scale ('' for its own height). */
	function fitHeight(row: HTMLElement): string {
		const scale = scaleOf(row);
		const lines = row.firstElementChild;
		return scale < 1 && lines instanceof HTMLElement ? `${lines.offsetHeight * scale}px` : '';
	}
	/** A row takes the room its lines are drawn in: their layout height times the row's scale. */
	function fit(row: HTMLElement) {
		row.style.height = fitHeight(row);
	}
	/** Fits a row again when its lines change height by themselves (a font arriving). */
	function fitted(lines: HTMLElement) {
		const watch = new ResizeObserver(() => lines.parentElement && fit(lines.parentElement));
		watch.observe(lines);
		return () => watch.disconnect();
	}
	/** Rows still in the column (a row that is leaving is taken out of it). */
	function inColumn(): HTMLElement[] {
		return [...(box?.children ?? [])].filter((el): el is HTMLElement => el instanceof HTMLElement && el.style.position !== 'absolute');
	}

	// Before the rows change: where each one is, read before Svelte updates the page.
	$effect.pre(() => {
		void rows;
		for (const el of untrack(inColumn)) {
			// Mid-glide, the row is seen scaled: its letters are that much bigger or smaller.
			const style = getComputedStyle(el);
			const seenScale = new DOMMatrix(style.transform).a || 1;
			// The exact width (offsetWidth rounds), so the line wraps the same once it is taken out.
			before.set(el, { seen: el.getBoundingClientRect(), scale: scaleOf(el) * seenScale, place: { top: el.offsetTop, left: el.offsetLeft, width: style.width } });
		}
	});

	/**
	 * After the rows change: each row takes the room of its new size, then each row that stays glides
	 * from where it was seen to its new place and size on the "Even glide" curve (Trevor, 2026-12-13;
	 * first approved as mockup G, "Lines glide up",
	 * 2026-12-06). It is scaled by how its drawn size changes, so the letters start the size they
	 * were seen at and grow or shrink to their new size. With reduced motion, lines take their new
	 * place at once. Done here rather than with Svelte's `animate`, which only knows the row's box
	 * before and after (not its drawn size) and places a leaving row from where the new row pushed it.
	 *
	 * Every row is read, then every row is written, then read again: reading a row's size after
	 * writing another's makes the browser lay the page out again for each row, all in the frame where
	 * the singer reaches the next line, and on a slow device that frame was late.
	 */
	$effect(() => {
		void rows;
		const staying = untrack(inColumn);
		const heights = staying.map(fitHeight);
		staying.forEach((el, i) => {
			el.style.height = heights[i];
			if (!reduced) gliding.get(el)?.cancel();
		});
		if (reduced) return;
		const places = staying.map((el) => el.getBoundingClientRect());
		const moves: number[] = [];
		staying.forEach((el, i) => {
			const was = before.get(el);
			if (!was) return;
			const from = was.seen;
			const to = places[i];
			const dx = from.left + from.width / 2 - (to.left + to.width / 2);
			const dy = from.top + from.height / 2 - (to.top + to.height / 2);
			moves.push(dy);
			const scale = was.scale / scaleOf(el);
			if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(scale - 1) < 0.005) return;
			gliding.set(
				el,
				el.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: 'none' }], {
					duration: GLIDE_MS,
					easing: GLIDE_EASING
				})
			);
		});
		step = glideStep(moves, px * NEAR_STEP);
	});
	/** How far a line leaving or coming in moves when no line stays to measure, as a share of the text size. */
	const NEAR_STEP = 0.6;

	/**
	 * A line leaving: it is taken out of the column at once, where it was, and fades as it rises one
	 * step with the lines that stay, on the same curve, so the column moves as one ("Even glide",
	 * Trevor, 2026-12-13) and nothing moves again when it is gone. Left in the
	 * column it pushed the box open to four rows for a moment, then the rows jumped back when it went
	 * (Trevor, 2026-12-07: "there is a moment when there is four lines, then the top disappears, and
	 * the lines bounce down").
	 */
	function leave(node: HTMLElement) {
		const place = before.get(node)?.place;
		if (place) {
			node.style.position = 'absolute';
			node.style.top = `${place.top}px`;
			node.style.left = `${place.left}px`;
			node.style.width = place.width;
			node.style.margin = '0';
		}
		if (reduced) return fade(node, { duration: 300 });
		// A line still gliding from the change before rises on from where it is seen.
		const glide = gliding.get(node);
		const seen = glide?.playState === 'running' ? getComputedStyle(node).transform : 'none';
		glide?.cancel();
		return rise(node, true, seen === 'none' ? '' : seen);
	}
	/** A line coming in, or coming back before it had gone: back in the column, rising one step into place with the others. */
	function arrive(node: HTMLElement) {
		for (const key of ['position', 'top', 'left', 'width', 'margin'] as const) node.style[key] = '';
		if (reduced) return fade(node, { duration: 300 });
		return rise(node, false);
	}
	/** The rise of each line leaving or coming in. */
	const rising = new WeakMap<Element, Animation>();
	/**
	 * A line leaving fades as it rises one `step` from where it is seen (`from`, a transform); a line
	 * coming in rises one step into place as it shows. Both on the glide's own curve. Given to Svelte
	 * as a function, which it calls once the page is updated and `step` is measured, so the rise
	 * starts in the same frame the other lines start to glide. The browser draws the rise from its
	 * two ends; Svelte only keeps a leaving line in the page until it ends.
	 */
	function rise(node: HTMLElement, leaving: boolean, from = '') {
		return () => {
			rising.get(node)?.cancel();
			const away = { transform: `${from} translateY(${leaving ? -step : step}px)`, opacity: 0 };
			const here = { transform: from || 'none', opacity: 1 };
			rising.set(node, node.animate(leaving ? [here, away] : [away, here], { duration: GLIDE_MS, easing: GLIDE_EASING, fill: leaving ? 'forwards' : 'none' }));
			return { duration: GLIDE_MS };
		};
	}
</script>

<div
	class="lyrics {backdrop}"
	class:sides
	bind:this={box}
	style:font-family={fontStack}
	style:min-height={boxHeight ? `${boxHeight}px` : null}
	aria-live="off">
	{#if sides && heads.length === 2}
		<div class="heads">
			{#each heads as head, i (i)}<span class="head" style:color={head.color}><span class="dot" style:background={head.color}></span><span dir="auto"
						>{head.name}</span
					></span
				>{/each}
		</div>
	{/if}
	{#snippet one(line: ShownLine, pair: number)}
		{@const romanOnly = romanization === 'instead'}
		{@const hasRoman = romanization !== 'off' && (line.roman !== undefined || line.words.some((w) => w.roman !== undefined))}
		{@const tag = tags?.get(line.index)}
		{@const side = sides && tag ? tag.side : 'middle'}
		{@const edge = tag && !tag.everyone ? tag.color : 'transparent'}
		<div
			class="line {side}"
			class:current={line.current}
			style:--edge={edge}
		>
			<div class="sized" style:font-size="{lyricLineSize(px, line.words.map((word) => word.text), pair, sides, wide)}px">
			<p class="text" dir="auto" style:color={line.current ? palette.unsung : palette.next}>
				{#if tag && !sides}<span class="tag" class:everyone={tag.everyone} style:background={tag.everyone ? null : tag.color}
						>{#if tag.everyone}{#each tag.dots as dot, d (d)}<span class="dot" style:background={dot}></span>{/each}{/if}<span
							dir="auto">{tag.label}</span
						></span
					>{/if}
				{#each line.words as word, i (i)}
					{@const wordColor = litColor(tag, i)}
					{@const shown = romanOnly && word.roman ? word.roman : word.text}
					{@const active = line.current && word.progress > 0 && word.progress < 1}
					<span
						class="word"
						class:wipe={wiping}
						class:under={highlight === 'underline' && line.current && word.progress > 0}
						style={wordStyle(word.progress, wordColor, line.current)}
						style:text-decoration-color={wordColor}
						>{#if highlight === 'ball' && active}<span
								class="ball"
								class:still={reduced}
								style:background={wordColor}
								style:transform={reduced ? '' : `translateY(${-Math.sin(word.progress * Math.PI) * 0.35}em)`}
							></span>{/if}{shown}</span
					>{' '}
				{/each}
				{#if romanOnly && line.roman}<span class="roman-line">{line.roman}</span>{/if}
			</p>
			{#if hasRoman && !romanOnly}
				<p class="roman" dir="auto" style:color={line.current ? palette.next : palette.next}>
					{#if line.roman}
						{line.roman}
					{:else}
						{#each line.words as word, i (i)}<span style={line.current ? `color: ${word.progress > 0 ? sung : palette.next}` : ''}
								>{word.roman ?? word.text}</span
							>{' '}{/each}
					{/if}
				</p>
			{/if}
			</div>
		</div>
	{/snippet}
	{#each rows as key (key)}
		<!-- One line, or lines sung at the same time by different singers (approved mockup "Two singers
		     at once", 2026-12-06): one block with a bar, or one row on two sides. The group glides as one.
		     Or the cue, one current row high, in the middle place. A row is its lines' layout drawn at
		     the row's scale (scaleOf), in the room that takes (fit). -->
		{@const group = itemOf(key).group}
		{@const scale = group ? lyricLineScale(group[0].current, group.length) : 1}
		<div
			class={group ? `row ${group.length > 1 ? 'stretch' : sideOf(group[0])}` : 'row cue-slot'}
			data-scale={scale}
			style:min-height={group ? null : `${Math.round(px * 1.12)}px`}
			style:font-size={group ? null : `${Math.round(px * 0.5)}px`}
			in:arrive
			out:leave>
			{#if group}
				<div
					class="group {group.length > 1 ? 'middle' : sideOf(group[0])}"
					class:pair={group.length > 1}
					class:across={sides && group.length === 2}
					style:transform={scale < 1 ? `scale(${scale})` : null}
					{@attach fitted}>
					{#each group as line (line.index)}{@render one(line, group.length)}{/each}
				</div>
			{:else if cue}
				{@render cue()}
			{/if}
		</div>
	{/each}
</div>

<style>
	.lyrics {
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 16px;
		padding: 24px 28px;
		border-radius: 28px;
		text-align: center;
		/* Lines leaving are placed in the box while they fade (leave). */
		position: relative;
	}
	.lyrics.sides {
		align-self: stretch;
	}
	.soft {
		background: rgba(15, 10, 28, 0.55);
	}
	.solid {
		background: var(--black);
	}
	.line {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.sized {
		display: flex;
		flex-direction: column;
		gap: 4px;
		line-height: 1.12;
	}
	/* The line just sung and the one coming up change colour over the glide, not at once. */
	.text,
	.word {
		transition: color 0.45s ease-out;
	}
	/* A wiping word: the sung part in --lit up to --at, the rest in --dim. The two colours are
	   registered below so they fade like `color` does; the wipe itself follows the song. */
	.word.wipe {
		background: linear-gradient(90deg, var(--lit) var(--at), var(--dim) var(--at));
		-webkit-background-clip: text;
		background-clip: text;
		color: transparent;
		transition:
			--lit 0.45s ease-out,
			--dim 0.45s ease-out;
	}
	@property --lit {
		syntax: '<color>';
		inherits: false;
		initial-value: transparent;
	}
	@property --dim {
		syntax: '<color>';
		inherits: false;
		initial-value: transparent;
	}
	/* A row: the room its lines take at the row's scale (fit). */
	.row {
		max-width: 100%;
	}
	.row.start,
	.row.end {
		max-width: 62%;
	}
	/* A row on a side glides from that side's edge, as its lines are drawn from it. */
	.row.start {
		align-self: flex-start;
		transform-origin: left center;
	}
	.row.end {
		align-self: flex-end;
		transform-origin: right center;
	}
	:global([dir='rtl']) .row.start {
		transform-origin: right center;
	}
	:global([dir='rtl']) .row.end {
		transform-origin: left center;
	}
	.row.stretch {
		align-self: stretch;
	}
	.cue-slot {
		display: flex;
		align-items: center;
		justify-content: center;
	}
	/* The row's lines, laid out at their size as the current line and drawn at the row's scale from
	   the edge they sit on, so they stay on their side and in the middle. */
	.group {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
		transform-origin: top center;
	}
	.group.start {
		transform-origin: top left;
	}
	.group.end {
		transform-origin: top right;
	}
	:global([dir='rtl']) .group.start {
		transform-origin: top right;
	}
	:global([dir='rtl']) .group.end {
		transform-origin: top left;
	}
	.pair {
		padding-inline-start: 14px;
		border-inline-start: 4px solid color-mix(in srgb, var(--text) 35%, transparent);
	}
	.pair.across {
		flex-direction: row;
		justify-content: space-between;
		align-items: flex-start;
		gap: 24px;
		padding-inline-start: 0;
		border-inline-start: none;
	}
	.pair.across .line {
		max-width: 48%;
	}
	.line.start,
	.line.end {
		padding-inline: 18px;
	}
	.line.start {
		align-self: flex-start;
		text-align: start;
		border-inline-start: 6px solid var(--edge);
	}
	.line.end {
		align-self: flex-end;
		text-align: end;
		border-inline-end: 6px solid var(--edge);
	}
	.tag {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		margin-inline-end: 0.4em;
		padding: 0.1em 0.45em;
		border-radius: 0.3em;
		color: var(--bg-stage);
		font-size: max(16px, 0.5em);
		font-weight: 700;
		text-transform: uppercase;
		vertical-align: middle;
		line-height: 1.3;
	}
	.tag.everyone {
		background: rgba(255, 255, 255, 0.14);
		color: var(--text);
	}
	.heads {
		display: flex;
		justify-content: space-between;
		align-self: stretch;
		font-size: 22px;
		font-weight: 700;
	}
	.head {
		display: inline-flex;
		align-items: center;
		gap: 10px;
	}
	.head .dot {
		width: 14px;
		height: 14px;
	}
	.dot {
		width: 0.6em;
		height: 0.6em;
		border-radius: 50%;
	}
	/* One weight for every line: a bolder current line is wider, and its words would move rows. */
	.text {
		font-weight: 700;
	}
	.text,
	.roman {
		margin: 0;
	}
	.roman {
		font-size: 0.5em;
		font-weight: 400;
	}
	.roman-line {
		display: none;
	}
	.word {
		position: relative;
	}
	.under {
		text-decoration-line: underline;
		text-decoration-thickness: 0.08em;
		text-underline-offset: 0.16em;
	}
	.ball {
		position: absolute;
		left: 50%;
		top: -0.45em;
		width: 0.28em;
		height: 0.28em;
		margin-left: -0.14em;
		border-radius: 50%;
	}
</style>
