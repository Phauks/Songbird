<script lang="ts">
	// The lyric lines on the stage, drawn with the host's reading settings (approved "Lyrics and
	// reading" mockup, 2026-12-03): size, lines, highlight, colours, backdrop, motion and
	// romanization. Timing comes from the song's timed lyrics (lyricWindow in look.ts).
	import { fitSize, LYRIC_SIZES, type Backdrop, type Palette, type Romanization, type ShownLine } from '#lib/core/stage/look.ts';
	import type { DisplaySettings } from '#lib/core/room/queue.ts';
	import type { Snippet } from 'svelte';
	import { cubicOut } from 'svelte/easing';
	import { fade, fly } from 'svelte/transition';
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
		boxHeight = 0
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
		/** The count-in or the break timer (LyricsCue.svelte), drawn in the current line's place
		 * while `waiting` (approved mockup "I · Cue in the middle", 2026-12-06). */
		cue?: Snippet;
		/** A cue shows: no line is current, and the lines marked `next` wait below it. */
		waiting?: boolean;
		/** The box's height for the whole song, in stage pixels (lyricsBoxHeight in look.ts). */
		boxHeight?: number;
	} = $props();

	const sung = $derived(palette.sung ?? singerColor);
	/** In a duet each singer's words light in their own colour; everyone lines keep the scheme's. */
	function litColor(tag: LineTag | undefined, word: number): string {
		if (!tag) return sung;
		const own = tag.wordColors ? tag.wordColors[word] : tag.everyone ? null : tag.color;
		return own ?? palette.sung ?? EVERYONE;
	}
	const EVERYONE = '#f6f0ff';
	const px = $derived(LYRIC_SIZES[size]);

	/** How a word looks for its progress, under the chosen highlight, in the colour of whoever sings it. */
	function wordStyle(progress: number, sung: string): string {
		if (highlight === 'wipe' && !reduced && progress > 0 && progress < 1) {
			const at = (progress * 100).toFixed(1);
			return `background: linear-gradient(90deg, ${sung} ${at}%, ${palette.unsung} ${at}%); -webkit-background-clip: text; background-clip: text; color: transparent;`;
		}
		const lit = highlight === 'ball' ? progress >= 1 : progress > 0;
		return `color: ${lit ? sung : palette.unsung};`;
	}

	const fontStack = $derived(`'${font}', system-ui, sans-serif`);

	/** How long a line takes to move to its new place when the singer reaches the next line
	 * (approved mockup G, "Lines glide up", 2026-12-06). Calm motion only: no flashing rule. */
	const GLIDE_MS = 450;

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
	/** A line's side in the two-sides view. */
	function sideOf(line: ShownLine): LineTag['side'] {
		const tag = tags?.get(line.index);
		return sides && tag ? tag.side : 'middle';
	}

	/**
	 * Moves a line from where it was to its new place and size. Like Svelte's `flip`, but with one
	 * scale for both directions, so a line that wraps differently as the current line is not
	 * stretched on the way. With reduced motion, lines take their new place at once.
	 */
	function glide(node: Element, { from, to }: { from: DOMRect; to: DOMRect }) {
		const dx = from.left + from.width / 2 - (to.left + to.width / 2);
		const dy = from.top + from.height / 2 - (to.top + to.height / 2);
		const scale = Math.sqrt((from.width * from.height) / Math.max(1, to.width * to.height)) || 1;
		const base = getComputedStyle(node).transform;
		const start = base === 'none' ? '' : base;
		return {
			duration: reduced ? 0 : GLIDE_MS,
			easing: cubicOut,
			css: (t: number, u: number) =>
				`transform: ${start} translate(${u * dx}px, ${u * dy}px) scale(${t + u * scale});`
		};
	}
</script>

<div
	class="lyrics {backdrop}"
	class:sides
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
		{@const letters = line.words.reduce((n, w) => n + w.text.length + 1, 0)}
		{@const tag = tags?.get(line.index)}
		{@const side = sides && tag ? tag.side : 'middle'}
		{@const edge = tag && !tag.everyone ? tag.color : 'transparent'}
		<div
			class="line {side}"
			class:current={line.current}
			style:--edge={edge}
		>
			<div
				class="sized"
				style:font-size="{fitSize(line.current ? Math.round(px * (pair > 1 ? 0.8 : 1)) : Math.round(px * 0.6), letters, sides && pair > 1 ? 560 : 1020, line.current && pair < 2 ? 2 : 1)}px">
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
						class:under={highlight === 'underline' && line.current && word.progress > 0}
						style={line.current ? wordStyle(word.progress, wordColor) : ''}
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
	{#each items as item (item.key)}
		<!-- One line, or lines sung at the same time by different singers (approved mockup "Two singers
		     at once", 2026-12-06): one block with a bar, or one row on two sides. The group glides as one.
		     Or the cue, one current row high, in the middle place. -->
		{@const group = item.group}
		<div
			class={group ? `group ${group.length > 1 ? 'middle' : sideOf(group[0])}` : 'cue-slot'}
			class:pair={group && group.length > 1}
			class:row={sides && group?.length === 2}
			style:min-height={group ? null : `${Math.round(px * 1.12)}px`}
			style:font-size={group ? null : `${Math.round(px * 0.5)}px`}
			animate:glide
			in:fly={{ y: reduced ? 0 : 24, duration: reduced ? 300 : GLIDE_MS, easing: cubicOut }}
			out:fade={{ duration: reduced ? 300 : GLIDE_MS * 0.6 }}>
			{#if group}
				{#each group as line (line.index)}{@render one(line, group.length)}{/each}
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
	}
	.lyrics.sides {
		align-self: stretch;
	}
	.soft {
		background: rgba(15, 10, 28, 0.55);
	}
	.solid {
		background: #000;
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
	.group {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
		max-width: 100%;
	}
	.cue-slot {
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.group.start,
	.group.end {
		max-width: 62%;
	}
	.group.start {
		align-self: flex-start;
	}
	.group.end {
		align-self: flex-end;
	}
	.pair {
		align-self: stretch;
		padding-inline-start: 14px;
		border-inline-start: 4px solid color-mix(in srgb, var(--text) 35%, transparent);
	}
	.pair.row {
		flex-direction: row;
		justify-content: space-between;
		align-items: flex-start;
		gap: 24px;
		padding-inline-start: 0;
		border-inline-start: none;
	}
	.pair.row .line {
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
	.line.current .text {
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
