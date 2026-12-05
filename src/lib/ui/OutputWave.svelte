<script lang="ts">
	// The output wave under the Master slider (approved "Output sound" mockup, Trevor 2026-12-05,
	// page "Output sound" on https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): the sound the
	// speakers play, the last 8 seconds left of the now line and the next 3 faded to its right. Each
	// part is a layer in its own color (--part-* tokens), mics on the outside; Master muted draws it
	// grey. It moves only sideways and smoothly, with fixed colors (no flashing rule, 2026-12-04);
	// with reduced motion the wave stands still and the line moves across. The rules are in
	// core/sound/output-wave.ts. It shows what the faders show, so screen readers skip it.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { PartMeters } from '#lib/client/part-meters.svelte.ts';
	import { sharedSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { songSecondsAt } from '#lib/core/room/queue.ts';
	import { songPlaying } from '#lib/core/updates/reload.ts';
	import { WAVE_LAYERS, WAVE_PAST, micAmplitude, waveColumns, waveMuted, waveWindow, type WaveColumn, type WaveLayer } from '#lib/core/sound/output-wave.ts';

	let { room, meters }: { room: RoomConnection | null; meters: PartMeters } = $props();

	let canvas = $state<HTMLCanvasElement | null>(null);

	$effect(() => {
		const element = canvas;
		if (!element) return;
		const context = element.getContext('2d');
		if (!context) return;
		const style = getComputedStyle(element);
		const color = (name: string) => style.getPropertyValue(name).trim() || '#888';
		const colors = Object.fromEntries(WAVE_LAYERS.map((layer) => [layer, color(`--part-${layer}`)])) as Record<WaveLayer, string>;
		const grey = color('--part-muted');
		const line = color('--border-strong');
		const now = color('--text');
		const motion = matchMedia('(prefers-reduced-motion: reduce)');

		// The mics' sound by envelope frame, as this screen measured it while the song played.
		const heard = new Map<number, number>();
		let heardSong: string | null = null;
		let last = '';
		let frame = 0;

		const draw = () => {
			frame = requestAnimationFrame(draw);
			if (document.visibilityState !== 'visible') return;
			const width = element.clientWidth;
			const height = element.clientHeight;
			const ratio = devicePixelRatio || 1;
			if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
				element.width = Math.round(width * ratio);
				element.height = Math.round(height * ratio);
				last = '';
			}
			const connection = room;
			const state = connection?.state;
			const envelopes = meters.envelopes;
			const song = state?.nowPlaying?.song.id ?? null;
			if (song !== heardSong) {
				heard.clear();
				heardSong = song;
			}
			const t = state && connection ? songSecondsAt(state, connection.serverNow()) : 0;
			const playing = songPlaying(state);
			const fps = envelopes?.fps ?? 30;
			const speakers = sharedSpeakers.current;
			if (playing && speakers?.here && speakers.monitor?.levels) {
				const amp = micAmplitude(speakers.monitor.levels());
				const at = Math.round(t * fps);
				if (amp > 0) heard.set(at, amp);
				for (const key of heard.keys()) if (key < at - (WAVE_PAST + 1) * fps) heard.delete(key);
			}
			const view = waveWindow(t, motion.matches);
			const columns: WaveColumn[] = state && song && envelopes ? waveColumns(envelopes, view, state.mix, (at) => heard.get(at)) : [];
			const muted = state ? waveMuted(state.mix) : false;
			// Nothing to draw again while nothing changed (paused, or between songs).
			const key = `${width}x${height}:${view.from.toFixed(3)}:${t.toFixed(3)}:${columns.length}:${muted}:${JSON.stringify(state?.mix ?? null)}:${heard.size}`;
			if (key === last) return;
			last = key;

			context.setTransform(ratio, 0, 0, ratio, 0, 0);
			context.clearRect(0, 0, width, height);
			const middle = height / 2;
			const reach = middle - 3;
			const x = (seconds: number) => ((seconds - view.from) / (view.to - view.from)) * width;
			const nowX = x(view.now);

			const layers = () => {
				const below = columns.map(() => 0);
				for (const layer of WAVE_LAYERS) {
					const top = columns.map((column, i) => below[i] + (column.layers[layer] ?? 0));
					if (top.every((value, i) => value === below[i])) continue;
					context.fillStyle = muted ? grey : colors[layer];
					for (const side of [-1, 1]) {
						context.beginPath();
						columns.forEach((column, i) => context.lineTo(x(column.t), middle + side * top[i] * reach));
						for (let i = columns.length - 1; i >= 0; i--) context.lineTo(x(columns[i].t), middle + side * below[i] * reach);
						context.closePath();
						context.fill();
					}
					top.forEach((value, i) => (below[i] = value));
				}
			};

			if (columns.length) {
				// What has played, then what is coming, faded.
				for (const [from, to, alpha] of [
					[0, nowX, muted ? 0.5 : 1],
					[nowX, width, muted ? 0.2 : 0.38]
				] as const) {
					context.save();
					context.beginPath();
					context.rect(from, 0, to - from, height);
					context.clip();
					context.globalAlpha = alpha;
					layers();
					context.restore();
				}
			}

			context.fillStyle = line;
			context.fillRect(0, Math.round(middle) - 0.5, width, 1);
			if (song) {
				context.fillStyle = now;
				context.fillRect(Math.round(nowX) - 1, 3, 2, height - 6);
			}
		};
		frame = requestAnimationFrame(draw);
		return () => cancelAnimationFrame(frame);
	});
</script>

<div class="wave"><canvas bind:this={canvas} aria-hidden="true"></canvas></div>

<style>
	/* As tall as the room beside it allows (Key and Tempo), never less than 6rem; the canvas fills it. */
	.wave {
		position: relative;
		flex: 1;
		margin-bottom: 0.35rem;
		min-height: 6rem;
		border-radius: calc(var(--radius) - 0.2rem);
		background: var(--bg);
		overflow: hidden;
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	@container (max-width: 26rem) {
		.wave {
			min-height: 4.5rem;
		}
	}
</style>
