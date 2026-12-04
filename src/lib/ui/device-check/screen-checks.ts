/**
 * Device checks that test the screen itself, so they run in the page rather than on the room
 * server (src/lib/core/checks/index.ts, SCREEN_CHECK_IDS): whether this window draws the stage's
 * shader looks smoothly (and which graphics it draws with), and whether it can change key and
 * tempo live. Each is a `DeviceCheck`
 * like the others, and the page sends its results to be saved with them.
 */
import type { CheckFact, DeviceCheck } from '#lib/core/checks/device-check.ts';
import { makeTestClip } from '#lib/core/checks/test-clip.ts';
import { SHADERS } from '#lib/core/stage/look.ts';
import { DRAW_HEIGHT, DRAW_WIDTH, makeShaderScene } from '#lib/client/visuals.ts';
import type { StretchFactory } from '#lib/client/signalsmith-transport.ts';

/** How long the drawing test draws, in ms. */
const DRAW_MS = 2000;

/**
 * Frames a second at which the shader looks count as smooth. The stage already falls back to
 * plainer looks when frames drop (the governor in look.ts); 50 is our own line for "smooth".
 */
export const SMOOTH_FPS = 50;

/**
 * How many times faster than real time one stretcher must run. The stage runs two (shifted and
 * kept stems), and the page does other work too, so we ask for plenty of room: our own figure.
 */
export const STRETCH_HEADROOM = 4;

/**
 * The graphics the window draws with, as the browser names them. Browsers may round the name off
 * for privacy, so it can be general ("ANGLE (Intel, Intel(R) UHD Graphics ...)").
 */
function rendererName(canvas: HTMLCanvasElement): string | undefined {
	const gl = canvas.getContext('webgl2');
	if (!gl) return undefined;
	const info = gl.getExtension('WEBGL_debug_renderer_info');
	const name: unknown = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
	return typeof name === 'string' && name ? name.slice(0, 120) : undefined;
}

export const stageVisualsCheck: DeviceCheck = {
	id: 'stage-visuals',
	area: 'stage',
	cost: 'quick',
	runsOn: ['desktop', 'box', 'android', 'ios'],
	async run({ signal }) {
		const canvas = document.createElement('canvas');
		canvas.width = DRAW_WIDTH;
		canvas.height = DRAW_HEIGHT;
		const scene = makeShaderScene(canvas, SHADERS[0]);
		if (!scene) return { verdict: 'not-here', facts: [{ code: 'webgl2', value: false }] };
		try {
			const frames = await new Promise<number>((resolve) => {
				let count = 0;
				const start = performance.now();
				const step = (now: number) => {
					const t = (now - start) / 1000;
					scene.draw({ t, dt: 1 / 60, levels: { vocals: 0.5, drums: 0.5, bass: 0.5, other: 0.5, energy: 0.5 }, brightness: 0.7, colors: ['#ff4f9a', '#49b6ff'] });
					count++;
					if (now - start >= DRAW_MS || signal.aborted) resolve(count / ((now - start) / 1000));
					else requestAnimationFrame(step);
				};
				requestAnimationFrame(step);
			});
			const fps = Math.round(frames);
			const renderer = rendererName(canvas);
			const facts: CheckFact[] = [{ code: 'fps', value: fps, unit: 'fps' }];
			if (renderer) facts.push({ code: 'renderer', value: renderer });
			return { verdict: fps >= SMOOTH_FPS ? 'ready' : 'slow', facts };
		} finally {
			scene.dispose();
		}
	}
};

export const keyAndTempoCheck: DeviceCheck = {
	id: 'key-and-tempo',
	area: 'stage',
	cost: 'quick',
	runsOn: ['desktop', 'box', 'android', 'ios'],
	async run() {
		if (typeof OfflineAudioContext === 'undefined' || typeof AudioWorkletNode === 'undefined') return { verdict: 'not-here', facts: [] };
		const seconds = 10;
		const clip = makeTestClip(seconds);
		const context = new OfflineAudioContext(2, clip.rate * seconds, clip.rate);
		const buffer = context.createBuffer(2, clip.rate * seconds, clip.rate);
		const left = buffer.getChannelData(0);
		const right = buffer.getChannelData(1);
		for (let i = 0; i < left.length; i++) {
			left[i] = clip.samples[i * 2];
			right[i] = clip.samples[i * 2 + 1];
		}
		const make = (await import('signalsmith-stretch')).default as StretchFactory;
		const node = await make(context, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
		const source = context.createBufferSource();
		source.buffer = buffer;
		source.connect(node).connect(context.destination);
		source.start();
		// Up two semitones on live input, as the stage does for the music stems.
		await node.schedule({ active: true, semitones: 2 });
		const started = performance.now();
		await context.startRendering();
		const renderSeconds = (performance.now() - started) / 1000;
		const speed = renderSeconds > 0 ? seconds / renderSeconds : Number.POSITIVE_INFINITY;
		return {
			verdict: speed >= STRETCH_HEADROOM ? 'ready' : 'slow',
			facts: [{ code: 'faster-than-playing', value: Math.round(speed * 10) / 10, unit: 'x' }]
		};
	}
};

export const SCREEN_CHECKS: readonly DeviceCheck[] = [stageVisualsCheck, keyAndTempoCheck];
