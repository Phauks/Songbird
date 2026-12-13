<script lang="ts">
	// What fills the stage behind everything else (approved Stage look mockups, 2026-12-03):
	// album glow, a stem visualizer, a shader scene or plain dark. It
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
	import {
		DRAW_HEIGHT,
		DRAW_WIDTH,
		hasWebGL2,
		makeShaderScene,
		makeVisualizer,
		type CanvasVisualizer,
		type ShaderScene
	} from '#lib/client/visuals.ts';
	import { canvasCanBlur, GlowPainter, GLOW_MARGIN, glowCanvasSize } from '#lib/client/glow-canvas.ts';
	import { GLOW_REDRAW_MS } from '#lib/core/stage/glow.ts';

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
		songKey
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

	const renderer = $derived(chooseRenderer(look, tier, reduced, webgl2));

	onMount(() => {
		webgl2 = hasWebGL2();
		glowOnCanvas = canvasCanBlur();
	});

	// The album glow, on one small canvas where the browser can blur on a canvas (glow.ts says why);
	// otherwise the three CSS blobs below.
	let glowOnCanvas = $state(false);
	let box = $state<HTMLDivElement | null>(null);
	let glowCanvas = $state<HTMLCanvasElement | null>(null);
	let stageWidth = $state(0);
	let stageHeight = $state(0);
	let artImage = $state<HTMLImageElement | null>(null);
	/** When the blobs started drifting, so a new song's colours or art carry on from where they were. */
	const glowStarted = performance.now();
	const glowPainter = new GlowPainter();
	$effect(() => {
		const src = art;
		if (!src || !glowOnCanvas) {
			artImage = null;
			return;
		}
		const image = new Image();
		image.decoding = 'async';
		image.onload = () => (artImage = image);
		image.src = src;
		return () => {
			image.onload = null;
		};
	});
	const glowSize = $derived(glowCanvasSize(stageWidth, stageHeight));
	$effect(() => {
		const target = glowCanvas;
		const still = renderer === 'still';
		if (!target || !box || (renderer !== 'glow' && !still) || stageWidth <= 0) return;
		const ctx = target.getContext('2d', { alpha: false });
		if (!ctx) return;
		const scene = {
			width: stageWidth,
			height: stageHeight,
			still,
			colors,
			background: getComputedStyle(box).backgroundColor,
			art: artImage
		};
		void glowSize;
		const paint = (now: number) => glowPainter.draw(ctx, { ...scene, seconds: (now - glowStarted) / 1000 });
		let drawn = performance.now();
		paint(drawn);
		if (still) return;
		let frame = requestAnimationFrame(function step(now) {
			if (now - drawn >= GLOW_REDRAW_MS) {
				drawn = now;
				paint(now);
			}
			frame = requestAnimationFrame(step);
		});
		return () => cancelAnimationFrame(frame);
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

<div class="background" aria-hidden="true" bind:this={box} bind:clientWidth={stageWidth} bind:clientHeight={stageHeight}>
	{#if (renderer === 'glow' || renderer === 'still') && glowOnCanvas}
		<canvas
			class="glow-canvas"
			bind:this={glowCanvas}
			width={glowSize.width}
			height={glowSize.height}
			style:inset="-{GLOW_MARGIN}px"
			style:width="calc(100% + {2 * GLOW_MARGIN}px)"
			style:height="calc(100% + {2 * GLOW_MARGIN}px)"
		></canvas>
	{:else if renderer === 'glow' || renderer === 'still'}
		<div class="glow" class:still={renderer === 'still'}>
			{#if art}<img src={art} alt="" />{/if}
			<span class="blob a" style:background={colors[0]}></span>
			<span class="blob b" style:background={colors[1]}></span>
			<span class="blob c" style:background={colors[0]}></span>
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
	.dim {
		position: absolute;
		inset: 0;
		background: var(--bg-stage);
		transition: opacity 1.2s ease;
	}
</style>
