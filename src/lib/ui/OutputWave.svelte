<script lang="ts">
	// The output wave under the Master slider (approved "Output sound" mockup, Trevor 2026-12-05,
	// page "Output sound" on https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): the sound the
	// speakers play, 6 seconds played left of the now line in the middle and the next 6 faded to its
	// right, with a mark under the wave for each second (Trevor picked "B: middle, second marks,
	// Now", 2026-12-05, page "Output wave: scale and now"). The word Now is gone and each second is a
	// faint line through the wave too (Trevor, 2026-12-07: "remove Now from the bottom of the audio
	// output, we need to better delineate the second lines in that area"). The parts rise
	// from the bottom line, one-sided, as a mirror image adds nothing (Trevor, 2026-12-05). Each
	// part is a layer in its own color (--part-* tokens), mics on top; Master muted draws it
	// grey. It moves only sideways and smoothly, with fixed colors (no flashing rule, 2026-12-04);
	// with reduced motion the wave stands still and the line moves across. It runs on real seconds
	// as the Soundstage's speakers play them (its delay, the tempo and the trim plan). The rules are
	// in core/sound/output-wave.ts. It shows what the faders show, so screen readers skip it.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { PartMeters } from '#lib/client/part-meters.svelte.ts';
	import { sharedSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { songPlaying } from '#lib/core/updates/reload.ts';
	import { playedMix } from '#lib/core/party/locks.ts';
	import { WAVE_LAYERS, WAVE_PAST, heardSeconds, micAmplitude, secondMarks, songAt, waveColumns, waveMuted, waveWindow, type WaveColumn, type WaveLayer } from '#lib/core/sound/output-wave.ts';

	let { room, meters }: { room: RoomConnection | null; meters: PartMeters } = $props();

	let canvas = $state<HTMLCanvasElement | null>(null);
	let marksCanvas = $state<HTMLCanvasElement | null>(null);

	$effect(() => {
		const element = canvas;
		const marksElement = marksCanvas;
		if (!element || !marksElement) return;
		const context = element.getContext('2d');
		const marksContext = marksElement.getContext('2d');
		if (!context || !marksContext) return;
		const style = getComputedStyle(element);
		const color = (name: string) => style.getPropertyValue(name).trim() || '#888';
		const colors = Object.fromEntries(WAVE_LAYERS.map((layer) => [layer, color(`--part-${layer}`)])) as Record<WaveLayer, string>;
		const grey = color('--part-muted');
		const line = color('--border-strong');
		const now = color('--text');
		const tick = color('--muted');
		const motion = matchMedia('(prefers-reduced-motion: reduce)');

		// The mics' sound by wave column, as this screen measured it while the song played.
		const heard = new Map<number, number>();
		let heardSong: string | null = null;
		let last = '';
		let frame = 0;

		const draw = () => {
			frame = requestAnimationFrame(draw);
			if (document.visibilityState !== 'visible') return;
			const width = element.clientWidth;
			const height = element.clientHeight;
			const marksHeight = marksElement.clientHeight;
			const ratio = devicePixelRatio || 1;
			if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
				element.width = Math.round(width * ratio);
				element.height = Math.round(height * ratio);
				last = '';
			}
			if (marksElement.width !== Math.round(width * ratio) || marksElement.height !== Math.round(marksHeight * ratio)) {
				marksElement.width = Math.round(width * ratio);
				marksElement.height = Math.round(marksHeight * ratio);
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
			const playback = song ? state?.playback : null;
			const t = playback && connection ? heardSeconds(playback, connection.serverNow(), state?.stageDelay ?? 0) : 0;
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
			// The wave shows what plays: the host's mix with what Games holds (party/locks.ts).
			const mix = state ? playedMix(state) : null;
			const columns: WaveColumn[] =
				state && mix && playback && envelopes ? waveColumns(envelopes, view, mix, (real) => songAt(playback, real), (at) => heard.get(at)) : [];
			const muted = mix ? waveMuted(mix) : false;
			// Nothing to draw again while nothing changed (paused, or between songs).
			const key = `${width}x${height}:${view.from.toFixed(3)}:${t.toFixed(3)}:${columns.length}:${muted}:${JSON.stringify(mix)}:${JSON.stringify(playback ?? null)}:${heard.size}`;
			if (key === last) return;
			last = key;

			context.setTransform(ratio, 0, 0, ratio, 0, 0);
			context.clearRect(0, 0, width, height);
			// One-sided: the parts rise from the bottom line (Trevor, 2026-12-05: a mirrored wave only
			// repeats itself, since the wave knows how loud each part is, not the sound's swing).
			const base = height - 1;
			const reach = height - 6;
			const x = (seconds: number) => ((seconds - view.from) / (view.to - view.from)) * width;
			const nowX = x(view.now);

			const layers = () => {
				const below = columns.map(() => 0);
				for (const layer of WAVE_LAYERS) {
					const top = columns.map((column, i) => below[i] + (column.layers[layer] ?? 0));
					if (top.every((value, i) => value === below[i])) continue;
					context.fillStyle = muted ? grey : colors[layer];
					context.beginPath();
					columns.forEach((column, i) => context.lineTo(x(column.t), base - top[i] * reach));
					for (let i = columns.length - 1; i >= 0; i--) context.lineTo(x(columns[i].t), base - below[i] * reach);
					context.closePath();
					context.fill();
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

			// A faint line through the wave at each second, over the parts, so the seconds read
			// against every color.
			const seconds = secondMarks(view);
			context.save();
			context.globalAlpha = 0.22;
			context.fillStyle = now;
			for (const second of seconds) context.fillRect(Math.round(x(second)), 0, 1, base);
			context.restore();

			context.fillStyle = line;
			context.fillRect(0, base, width, 1);
			if (song) {
				context.fillStyle = now;
				context.fillRect(Math.round(nowX) - 1, 3, 2, height - 6);
			}

			// A tick under the wave for each second, and the now line carried through.
			marksContext.setTransform(ratio, 0, 0, ratio, 0, 0);
			marksContext.clearRect(0, 0, width, marksHeight);
			marksContext.fillStyle = tick;
			for (const second of seconds) marksContext.fillRect(Math.round(x(second)), 0, 1, marksHeight);
			if (song) {
				marksContext.fillStyle = now;
				marksContext.fillRect(Math.round(nowX) - 1, 0, 2, marksHeight);
			}
		};
		frame = requestAnimationFrame(draw);
		return () => cancelAnimationFrame(frame);
	});
</script>

<div class="wave"><canvas bind:this={canvas} aria-hidden="true"></canvas></div>
<div class="marks" aria-hidden="true"><canvas bind:this={marksCanvas}></canvas></div>

<style>
	/* As tall as the room beside it allows (Key and Tempo), never less than 6rem; the canvas fills it. */
	.wave {
		position: relative;
		flex: 1;
		min-height: 6rem;
		border-radius: calc(var(--radius) - 0.2rem);
		background: var(--bg);
		overflow: hidden;
	}
	.wave canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	/* The second ticks, under the wave. */
	.marks {
		margin-bottom: 0.5rem;
	}
	.marks canvas {
		display: block;
		width: 100%;
		height: 0.5rem;
	}
	@container (max-width: 26rem) {
		.wave {
			min-height: 4.5rem;
		}
	}
</style>
