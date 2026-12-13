/**
 * The page's side of "Ready to host?" (rules in src/lib/core/checks/ready.ts): plays the test
 * tune, listens to a mic, times the room's answers and reads the rented GPU account from the relay.
 */
import { everyFrame } from '#lib/client/frame-loop.ts';
import { makeTestClip } from '#lib/core/checks/test-clip.ts';
import { CONNECTION_TRIES, gpuResult, micLevel, type GpuResult } from '#lib/core/checks/ready.ts';
import type { RentedGpuStatus } from '#lib/core/prep/rented-gpu.ts';

/** Plays the built-in test tune again and again until stopped. Throws when the page can't play sound. */
export async function playTestSound(): Promise<{ stop: () => void }> {
	const context = new AudioContext();
	await context.resume();
	const clip = makeTestClip(4, context.sampleRate);
	const frames = clip.samples.length / 2;
	const buffer = context.createBuffer(2, frames, clip.rate);
	const left = buffer.getChannelData(0);
	const right = buffer.getChannelData(1);
	for (let i = 0; i < frames; i++) {
		left[i] = clip.samples[i * 2];
		right[i] = clip.samples[i * 2 + 1];
	}
	const source = context.createBufferSource();
	source.buffer = buffer;
	source.loop = true;
	source.connect(context.destination);
	source.start();
	return {
		stop: () => {
			source.stop();
			void context.close();
		}
	};
}

export type MicProblem = 'denied' | 'none' | 'failed';

/** One mic on this device, its level 0 to 1 for the bar, and the inputs the host can pick from. */
export class MicListener {
	level = $state(0);
	inputs = $state<{ id: string; label: string }[]>([]);
	/** The input in use: its id, and its name once permission is given. */
	input = $state<{ id: string; label: string } | null>(null);
	private stream: MediaStream | null = null;
	private context: AudioContext | null = null;
	private stopMeter: (() => void) | null = null;

	/** Asks for the mic (the browser asks the host the first time) and starts the level bar. */
	async start(deviceId?: string): Promise<MicProblem | null> {
		this.stop();
		try {
			this.stream = await navigator.mediaDevices.getUserMedia({
				audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
			});
		} catch (error) {
			const name = error instanceof DOMException ? error.name : '';
			if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
			if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'none';
			return 'failed';
		}
		const track = this.stream.getAudioTracks()[0];
		this.input = { id: track?.getSettings().deviceId ?? '', label: track?.label ?? '' };
		// Names are only given out once the page may use a mic.
		const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
		this.inputs = devices.filter((d) => d.kind === 'audioinput' && d.deviceId).map((d) => ({ id: d.deviceId, label: d.label }));
		this.context = new AudioContext();
		const analyser = this.context.createAnalyser();
		analyser.fftSize = 2048;
		this.context.createMediaStreamSource(this.stream).connect(analyser);
		const samples = new Float32Array(analyser.fftSize);
		const tick = () => {
			analyser.getFloatTimeDomainData(samples);
			// Rises at once, falls slowly, so short sounds stay visible.
			this.level = Math.max(micLevel(samples), this.level * 0.9);
		};
		tick();
		this.stopMeter = everyFrame(tick, { extra: true });
		return null;
	}

	stop() {
		this.stopMeter?.();
		this.stopMeter = null;
		this.stream?.getTracks().forEach((track) => track.stop());
		void this.context?.close();
		this.stream = null;
		this.context = null;
		this.level = 0;
	}
}

/** Round trips to the room in ms, through the relay; null for a try that got no answer. */
export async function roomRoundTrips(hostKey: string): Promise<(number | null)[]> {
	const tries: (number | null)[] = [];
	for (let i = 0; i < CONNECTION_TRIES; i++) {
		const start = performance.now();
		try {
			const response = await fetch('/api/problems', { headers: { 'x-songbird-key': hostKey }, cache: 'no-store', signal: AbortSignal.timeout(5000) });
			await response.arrayBuffer();
			tries.push(response.status < 500 ? performance.now() - start : null);
		} catch {
			tries.push(null);
		}
	}
	return tries;
}

/** The rented GPU account as the check reads it, and the provider's name for the words. */
export async function checkRentedGpu(hostKey: string): Promise<GpuResult & { provider: string }> {
	const headers = { 'x-songbird-key': hostKey };
	let status: RentedGpuStatus | null = null;
	try {
		const response = await fetch('/api/gpu', { headers, cache: 'no-store' });
		if (response.ok) status = (await response.json()) as RentedGpuStatus;
	} catch {
		// Shown as no answer.
	}
	const provider = status?.providers[0]?.name ?? 'Vast.ai';
	let machines: number | null = null;
	if (status?.keySaved && status.problem?.code !== 'key-refused') {
		try {
			const response = await fetch('/api/gpu/offers', { headers, cache: 'no-store' });
			if (response.ok) machines = ((await response.json()) as { offers?: unknown[] }).offers?.length ?? 0;
		} catch {
			// Shown as no answer.
		}
	}
	return { ...gpuResult(status, machines), provider };
}
