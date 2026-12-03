<script lang="ts">
	// The lyric lines on the stage, drawn with the host's reading settings (approved "Lyrics and
	// reading" mockup, 2026-12-03): size, lines, highlight, colours, backdrop, motion and
	// romanization. Timing comes from the song's timed lyrics (lyricWindow in look.ts).
	import { fitSize, LYRIC_SIZES, type Backdrop, type Palette, type Romanization, type ShownLine } from '#lib/core/look.ts';
	import type { DisplaySettings } from '#lib/core/queue.ts';

	let {
		lines,
		size,
		font,
		highlight,
		palette,
		singerColor,
		backdrop,
		romanization,
		reduced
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
	} = $props();

	const sung = $derived(palette.sung ?? singerColor);
	const px = $derived(LYRIC_SIZES[size]);

	/** How a word looks for its progress, under the chosen highlight. */
	function wordStyle(progress: number): string {
		if (highlight === 'wipe' && !reduced && progress > 0 && progress < 1) {
			const at = (progress * 100).toFixed(1);
			return `background: linear-gradient(90deg, ${sung} ${at}%, ${palette.unsung} ${at}%); -webkit-background-clip: text; background-clip: text; color: transparent;`;
		}
		const lit = highlight === 'ball' ? progress >= 1 : progress > 0;
		return `color: ${lit ? sung : palette.unsung};`;
	}

	const fontStack = $derived(`'${font}', system-ui, sans-serif`);
</script>

<div class="lyrics {backdrop}" style:font-family={fontStack} aria-live="off">
	{#each lines as line (line.index)}
		{@const romanOnly = romanization === 'instead'}
		{@const hasRoman = romanization !== 'off' && (line.roman !== undefined || line.words.some((w) => w.roman !== undefined))}
		{@const letters = line.words.reduce((n, w) => n + w.text.length + 1, 0)}
		<div class="line" class:current={line.current} style:font-size="{fitSize(line.current ? px : Math.round(px * 0.6), letters, 1020, line.current ? 2 : 1)}px">
			<p class="text" dir="auto" style:color={line.current ? palette.unsung : palette.next}>
				{#each line.words as word, i (i)}
					{@const shown = romanOnly && word.roman ? word.roman : word.text}
					{@const active = line.current && word.progress > 0 && word.progress < 1}
					<span
						class="word"
						class:under={highlight === 'underline' && line.current && word.progress > 0}
						style={line.current ? wordStyle(word.progress) : ''}
						style:text-decoration-color={sung}
						>{#if highlight === 'ball' && active}<span
								class="ball"
								class:still={reduced}
								style:background={sung}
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
	{/each}
</div>

<style>
	.lyrics {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 16px;
		padding: 24px 28px;
		border-radius: 28px;
		text-align: center;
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
		gap: 4px;
		line-height: 1.12;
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
