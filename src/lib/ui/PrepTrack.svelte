<script lang="ts">
	// A song's preparation as one bar of six parts (find, download, remove lead vocals, split into
	// parts, make files, lyrics), from the approved mockup (Trevor 2026-12-05, "looks good":
	// https://claude.ai/artifact/HbVnSZWTA4DweBFKJiyGQD; vocal removal as two steps, Trevor
	// 2026-12-12: https://claude.ai/artifact/3t3KJHyZuM5SGH335aqm5j). Each part fills on the rented GPU's own
	// reports (src/lib/core/prep/prep-track.ts); the part running now has a slow sheen so it reads
	// as alive, which stays still for reduced motion. Nothing blinks or pulses.
	import { prepTrack, trackShare } from '#lib/core/prep/prep-track.ts';
	import type { SongPrep } from '#lib/core/prep/prep.ts';
	import { trackStepWords } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { prep, title, size = 'small' }: { prep: SongPrep | undefined; title: string; size?: 'small' | 'large' } = $props();

	const track = $derived(prepTrack(prep));
	const shown = $derived(track.segments.filter((segment) => segment.state !== 'off'));
	/** The whole bar's share done, for screen readers. */
	const share = $derived(trackShare(track));
</script>

<div
	class="track {size}"
	role="progressbar"
	aria-label={m.prep_track_label({ title })}
	aria-valuemin={0}
	aria-valuemax={100}
	aria-valuenow={Math.round(share * 100)}
	aria-valuetext={track.current ? trackStepWords(track.current) : undefined}
>
	{#each shown as segment (segment.step)}
		<span class="segment {segment.state}" title={trackStepWords(segment.step)}><i style:width="{segment.fill * 100}%"></i></span>
	{/each}
</div>

<style>
	.track {
		display: flex;
		gap: 4px;
		min-width: 0;
	}
	.segment {
		position: relative;
		flex: 1;
		height: 6px;
		border-radius: 3px;
		background: var(--border);
		overflow: hidden;
	}
	.large .segment {
		height: 10px;
		border-radius: 5px;
	}
	.segment i {
		display: block;
		height: 100%;
		background: var(--blue);
		transition: width 0.5s linear;
	}
	.done i {
		background: var(--violet);
	}
	.failed {
		background: var(--bad-border);
	}
	/* The part running now: a slow light passes along it, so a step with no number still moves. */
	.live::after {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--info) 45%, transparent), transparent) no-repeat;
		background-size: 40% 100%;
		animation: sweep 2.4s linear infinite;
	}
	@keyframes sweep {
		from {
			background-position: -100% 0;
		}
		to {
			background-position: 200% 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.live::after {
			animation: none;
			background: none;
		}
		.segment i {
			transition: none;
		}
	}
</style>
