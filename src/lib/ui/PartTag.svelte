<script lang="ts">
	// Who sings a line, as a small tag: the singer's name on their colour, or Everyone with one dot
	// per singer. The host's lyrics use it (approved mockup "Singers on every line", 2026-12-05); the
	// Soundstage draws the same tag at lyric size in LyricsView.svelte.
	import type { LineTag } from './parts-format.ts';

	let { tag }: { tag: LineTag } = $props();
</script>

<span class="tag" class:everyone={tag.everyone} style:background={tag.everyone ? null : tag.color}
	>{#if tag.everyone}{#each tag.dots as dot, d (d)}<span class="dot" style:background={dot}></span>{/each}{/if}<span dir="auto">{tag.label}</span></span
>

<style>
	.tag {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		align-self: flex-start;
		padding: 0.1em 0.45em;
		border-radius: 0.3em;
		color: var(--bg-stage);
		font-size: 0.7rem;
		font-weight: 700;
		text-transform: uppercase;
		line-height: 1.3;
	}
	.tag.everyone {
		background: rgba(255, 255, 255, 0.14);
		color: var(--text);
	}
	.dot {
		width: 0.65em;
		height: 0.65em;
		border-radius: 50%;
	}
</style>
