<script lang="ts">
	// The song's music video on stage, in video mode (approved Stage look mockups, 2026-12-03,
	// https://claude.ai/artifact/TjC8yqq2WM7N2LccfyCUEK): filling the stage behind the lyrics, or in
	// a window at the top of the right column. The stems carry the sound, so the video is muted and
	// follows the song time (video-sync.ts). If the video can't play, it steps aside for the look.
	import { videoStep, type SongClock } from '#lib/core/stage/video-sync.ts';

	let {
		src,
		layout,
		song,
		dim = 0
	}: {
		src: string;
		layout: 'full' | 'corner';
		song: SongClock;
		/** How much a full screen video is dimmed behind the lyrics, 0 to 100 (as the stage look). */
		dim?: number;
	} = $props();

	let video = $state<HTMLVideoElement | null>(null);
	let failed = $state(false);

	$effect(() => {
		void src;
		failed = false;
	});

	$effect(() => {
		if (!video || failed) return;
		const step = videoStep(song, { time: video.currentTime, duration: video.duration, seeking: video.seeking });
		if (video.playbackRate !== step.rate) video.playbackRate = step.rate;
		if (step.seek !== undefined) video.currentTime = step.seek;
		if (step.play && video.paused) video.play().catch(() => undefined);
		else if (!step.play && !video.paused) video.pause();
	});
</script>

{#if !failed}
	<div class="video {layout}" aria-hidden="true">
		<video bind:this={video} {src} muted playsinline preload="auto" disablepictureinpicture onerror={() => (failed = true)}></video>
		{#if layout === 'full'}<div class="dim" style:opacity={dim / 125}></div>{/if}
	</div>
{/if}

<style>
	.video {
		pointer-events: none;
		overflow: hidden;
		background: var(--bg-stage);
	}
	video {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
	.full {
		position: absolute;
		inset: 0;
	}
	.full video {
		object-fit: cover;
	}
	.corner {
		flex: none;
		aspect-ratio: 16 / 9;
		border: 2px solid var(--border-strong);
		border-radius: var(--radius-card);
		box-shadow: 0 12px 40px var(--scrim);
	}
	.dim {
		position: absolute;
		inset: 0;
		background: var(--bg-stage);
		transition: opacity 1.2s ease;
	}
</style>
