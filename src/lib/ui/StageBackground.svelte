<script lang="ts">
	// What fills the stage behind everything else (approved Stage look mockups, 2026-12-03):
	// album glow, a stem visualizer, a shader scene, plain dark or the host's own pictures. It
	// steps down by itself when the laptop cannot keep up, and holds still for reduced motion.
	import { onMount } from 'svelte';
	import {
		CalmReaction,
		chooseRenderer,
		FlashGuard,
		levelsAt,
		QualityGovernor,
		type Look,
		type Quality,
		type Shader,
		type StemEnvelopes,
		type StemSwitches,
		type Visualizer
	} from '#lib/core/stage/look.ts';
	import { slideAt } from '#lib/core/stage/pictures.ts';
	import type { PictureSource } from '#lib/client/pictures.svelte.ts';
	import {
		DRAW_HEIGHT,
		DRAW_WIDTH,
		hasWebGL2,
		makeShaderScene,
		makeVisualizer,
		type CanvasVisualizer,
		type ShaderScene
	} from '#lib/client/visuals.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		look,
		visualizer,
		shader,
		quality,
		reactTo,
		colors,
		art = undefined,
		t,
		envelopes,
		reduced,
		dim,
		songKey,
		pictures = null,
		pictureSeconds = 15,
		showNames = true
	}: {
		look: Look;
		visualizer: Visualizer;
		shader: Shader;
		quality: Quality;
		reactTo: StemSwitches;
		colors: readonly [string, string];
		art?: string;
		/** Song time in seconds, updated every frame by the stage. */
		t: number;
		envelopes: StemEnvelopes | null;
		reduced: boolean;
		/** How dark the cover over the look is, 0 to 100. */
		dim: number;
		/** Changes with each song, so quality is tried afresh. */
		songKey: string;
		/** The host's pictures folder, for the pictures look. */
		pictures?: PictureSource | null;
		pictureSeconds?: number;
		/** Guest photos show who sent them. */
		showNames?: boolean;
	} = $props();

	const governor = new QualityGovernor('auto');
	let tier = $state(governor.tier);
	let webgl2 = $state(true);
	let canvas = $state<HTMLCanvasElement | null>(null);

	$effect(() => {
		void songKey;
		governor.reset(quality);
		tier = governor.tier;
	});

	const chosen = $derived(chooseRenderer(look, tier, reduced, webgl2));
	// The pictures and guest photos looks show album glow until there is something to show.
	const files = $derived(pictures?.files ?? []);
	const renderer = $derived(chosen === 'slides' && files.length === 0 ? (reduced ? 'still' : 'glow') : chosen);

	// Pictures: which one shows by the wall clock, so every stage screen agrees.
	let now = $state(Date.now() / 1000);
	$effect(() => {
		if (renderer !== 'slides') return;
		let frame = requestAnimationFrame(function tick() {
			now = Date.now() / 1000;
			frame = requestAnimationFrame(tick);
		});
		return () => cancelAnimationFrame(frame);
	});
	const slide = $derived(renderer === 'slides' ? slideAt(files.length, now, pictureSeconds, reduced) : null);
	const layers = $derived(slide ? (slide.next === slide.index ? [slide.index] : [slide.index, slide.next]) : []);
	let urls = $state<Record<string, string>>({});
	$effect(() => {
		const source = pictures;
		const names = layers.map((i) => files[i]?.name).filter((name): name is string => !!name);
		for (const name of names)
			if (source && !(name in urls))
				void source.url(name).then((url) => {
					if (url) urls = { ...Object.fromEntries(Object.entries(urls).slice(-3)), [name]: url };
				});
	});

	onMount(() => {
		webgl2 = hasWebGL2();
	});

	// One drawing loop for whichever canvas look is showing.
	$effect(() => {
		const kind = renderer;
		const target = canvas;
		if (!target || (kind !== 'visualizer' && kind !== 'shader')) return;
		let scene: ShaderScene | null = null;
		let painter: CanvasVisualizer | null = null;
		let ctx: CanvasRenderingContext2D | null = null;
		if (kind === 'shader') {
			scene = makeShaderScene(target, shader);
			if (!scene) {
				webgl2 = false;
				return;
			}
		} else {
			ctx = target.getContext('2d');
			painter = makeVisualizer(visualizer);
		}
		// Calm reactions: brightness stays nearly still and stems move the look slowly, never in
		// flashes on the beat (Trevor, 2026-12-04). The flash guard stays as a backstop.
		const calm = new CalmReaction();
		const guard = new FlashGuard();
		let last = performance.now();
		let frame = requestAnimationFrame(function draw(now) {
			const dt = (now - last) / 1000;
			last = now;
			const next = governor.frame(dt * 1000);
			if (next !== tier) tier = next;
			const gentle = calm.next(levelsAt(envelopes, t, reactTo), Math.min(dt, 0.1));
			const levels = gentle.levels;
			const brightness = guard.next(gentle.brightness, now / 1000);
			const input = { t, dt: Math.min(dt, 0.1), levels, brightness, colors };
			if (scene) scene.draw(input);
			else if (ctx && painter) painter.draw(ctx, input);
			frame = requestAnimationFrame(draw);
		});
		return () => {
			cancelAnimationFrame(frame);
			scene?.dispose();
		};
	});
</script>

<div class="background" aria-hidden="true">
	{#if renderer === 'glow' || renderer === 'still'}
		<div class="glow" class:still={renderer === 'still'}>
			{#if art}<img src={art} alt="" />{/if}
			<span class="blob a" style:background={colors[0]}></span>
			<span class="blob b" style:background={colors[1]}></span>
			<span class="blob c" style:background={colors[0]}></span>
		</div>
	{:else if renderer === 'slides' && slide}
		<div class="slides" class:contain={look === 'photos'}>
			{#each layers as i, layer (files[i].name)}
				{@const file = files[i]}
				{#if urls[file.name]}
					{#if file.kind === 'video'}
						<video src={urls[file.name]} autoplay muted loop playsinline style:opacity={layer === 0 ? 1 : slide.fade}></video>
					{:else}
						<img src={urls[file.name]} alt="" style:opacity={layer === 0 ? 1 : slide.fade} />
					{/if}
					{#if showNames && file.from}
						<span class="from" dir="auto" style:opacity={layer === 0 ? 1 - slide.fade : slide.fade}>{m.stagebg_photo_from({ name: file.from })}</span>
					{/if}
				{/if}
			{/each}
		</div>
	{:else if renderer === 'visualizer' || renderer === 'shader'}
		{#key `${renderer}-${renderer === 'shader' ? shader : visualizer}`}
			<canvas bind:this={canvas} width={DRAW_WIDTH} height={DRAW_HEIGHT}></canvas>
		{/key}
	{/if}
	<div class="dim" style:opacity={renderer === 'plain' ? 0 : dim / 125}></div>
</div>

<style>
	.background {
		position: absolute;
		inset: 0;
		overflow: hidden;
		background: var(--bg-stage);
		pointer-events: none;
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.glow {
		position: absolute;
		inset: 0;
	}
	.glow img {
		position: absolute;
		inset: -10%;
		width: 120%;
		height: 120%;
		object-fit: cover;
		filter: blur(90px) saturate(1.3);
		opacity: 0.45;
	}
	.blob {
		position: absolute;
		border-radius: 50%;
		filter: blur(140px);
		animation: drift 38s ease-in-out infinite alternate;
	}
	.a {
		left: -8%;
		top: -18%;
		width: 52%;
		height: 92%;
		opacity: 0.42;
	}
	.b {
		right: -5%;
		top: 24%;
		width: 56%;
		height: 84%;
		opacity: 0.5;
		animation-duration: 47s;
		animation-direction: alternate-reverse;
	}
	.c {
		left: 26%;
		bottom: -34%;
		width: 44%;
		height: 58%;
		opacity: 0.18;
		animation-duration: 55s;
	}
	.still .blob {
		animation: none;
	}
	@keyframes drift {
		from {
			transform: translate(0, 0) scale(1);
		}
		to {
			transform: translate(6%, 8%) scale(1.15);
		}
	}
	.slides {
		position: absolute;
		inset: 0;
		background: var(--black);
	}
	.slides img,
	.slides video {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.slides.contain img {
		object-fit: contain;
		background: var(--black);
	}
	.from {
		position: absolute;
		inset-inline-start: 40px;
		bottom: 40px;
		z-index: 1;
		padding: 6px 16px;
		border-radius: var(--radius-pill);
		background: rgba(15, 10, 28, 0.8);
		color: var(--text);
		font-size: 22px;
		font-weight: 700;
	}
	.dim {
		position: absolute;
		inset: 0;
		background: var(--bg-stage);
		transition: opacity 1.2s ease;
	}
</style>
