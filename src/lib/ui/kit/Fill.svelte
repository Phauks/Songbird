<script lang="ts">
	// The filled part of a progress bar, drawn at `share` of its track's width. It is the whole
	// track's width, scaled down from its left edge, so moving it needs no new layout and the browser
	// can animate it away from the page's main thread
	// (https://developer.chrome.com/docs/lighthouse/performance/non-composited-animations); a fill
	// whose width changed laid the page out again on every frame of its move (thread "Stop frame drops
	// across the app", 2026-12-13). Put it inside the bar's track, which sets the height, the
	// rounded ends (with overflow: hidden) and the color (`--fill`, the accent by default).
	let {
		share,
		seconds = 0.25,
		easing = 'linear',
		still = false,
		from = 'left',
		round = 0,
		color
	}: {
		/** How much is filled, 0 to 1. */
		share: number;
		/** How long the fill takes to reach a new share, so it moves smoothly between updates. */
		seconds?: number;
		easing?: string;
		/** Jump to each new share at once (the Soundstage's reduce motion). */
		still?: boolean;
		/** The edge it fills from. */
		from?: 'left' | 'right';
		/** Rounded ends of the fill itself, in px, kept round at every share. */
		round?: number;
		color?: string;
	} = $props();

	const scale = $derived(Math.min(1, Math.max(0, share)));
	// Scaling squeezes the corners too; a wider horizontal radius cancels it at the share shown.
	const corners = $derived(round > 0 ? `${round / Math.max(scale, 0.001)}px / ${round}px` : null);
</script>

<span
	class="fill"
	aria-hidden="true"
	style:transform="scaleX({scale})"
	style:transform-origin="{from} center"
	style:transition={still ? 'none' : `transform ${seconds}s ${easing}`}
	style:border-radius={corners}
	style:background={color}
></span>

<style>
	.fill {
		display: block;
		width: 100%;
		height: 100%;
		background: var(--fill, var(--accent));
	}
	@media (prefers-reduced-motion: reduce) {
		.fill {
			transition: none !important;
		}
	}
</style>
