/**
 * A live singing mic in the browser: the PitchInput adapter for a guest's phone and for mics on
 * the host's computer (a USB mic, or one input of a two-input audio interface).
 *
 * Sound is read with getUserMedia and an AudioWorklet, pitch is found right here with YIN
 * (live-pitch.ts), and only the numbers leave the device (Trevor, 2026-12-03). Browsers only
 * allow a mic on a secure page (https or localhost: MDN, "MediaDevices: getUserMedia()",
 * Security), so phones use the room's https address on the Songbird relay.
 *
 * Timing: every reading is stamped on this device's Date.now() clock through the audio clock
 * (AudioContext.getOutputTimestamp). Any fixed lag in that path is the same for singing and for the
 * delay check's beeps, so the measured delay removes it too (mic-sync.ts).
 */
import { LivePitchDetector, type LivePitchFrame } from '#lib/core/singing/live-pitch.ts';
import { framesToMessage } from '#lib/core/singing/mic-protocol.ts';
import { findBeeps, type BeepPlan } from '#lib/core/singing/mic-sync.ts';
import type { PitchInput } from '#lib/core/ports.ts';

/** The AudioWorklet: passes blocks of one input channel to the page with their audio-clock frame. */
const WORKLET = `
class SongbirdTap extends AudioWorkletProcessor {
	constructor(options) {
		super();
		this.channel = options.processorOptions.channel || 0;
		this.block = new Float32Array(1024);
		this.filled = 0;
		this.start = 0;
	}
	process(inputs) {
		const input = inputs[0];
		const data = input[Math.min(this.channel, input.length - 1)];
		if (!data) return true;
		if (this.filled === 0) this.start = currentFrame;
		this.block.set(data, this.filled);
		this.filled += data.length;
		if (this.filled + 128 > this.block.length) {
			const samples = this.block.slice(0, this.filled);
			this.port.postMessage({ frame: this.start, samples }, [samples.buffer]);
			this.filled = 0;
		}
		return true;
	}
}
registerProcessor('songbird-tap', SongbirdTap);
`;

export interface MicInputOptions {
	/** The room's Mic id this input feeds. */
	micId: string;
	/** An audio input's deviceId from enumerateDevices, or the default mic when left out. */
	inputId?: string;
	/** Which input channel to use, so input 2 of an interface can be its own mic. */
	channel?: number;
	/** Called about 40 times a second with the input level, 0 to 1, for a meter. */
	onLevel?: (level: number) => void;
}

/** One block of mic audio with the device time (ms) of its first sample. */
interface Block {
	at: number;
	samples: Float32Array;
}

export class MicInput implements PitchInput {
	readonly micId: string;
	#options: MicInputOptions;
	#context: AudioContext | null = null;
	#stream: MediaStream | null = null;
	#node: AudioWorkletNode | null = null;
	#detector: LivePitchDetector | null = null;
	#onFrames: ((frames: LivePitchFrame[]) => void) | null = null;
	#listeners = new Set<(block: Block) => void>();
	/** Device ms of the detector's time zero. */
	#zero = 0;
	/** True while the browser is asked for the mic. */
	#opening = false;
	/** Counts each stop, so an open that a stop overtook can tell. */
	#opened = 0;
	/**
	 * Whether pitch is worked out. Off while the room is not scoring, so the meter and delay
	 * check still work but no pitch detection runs (Trevor, 2026-12-03: every step can be off).
	 */
	pitchOn = true;

	constructor(options: MicInputOptions) {
		this.micId = options.micId;
		this.#options = options;
	}

	/** True when this page may use a mic at all: a secure page in a browser that offers microphones. */
	static available(): boolean {
		return typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
	}

	/** The audio inputs on this device, labelled once mic permission was given. */
	static async inputs(): Promise<MediaDeviceInfo[]> {
		const all = await navigator.mediaDevices.enumerateDevices();
		return all.filter((d) => d.kind === 'audioinput');
	}

	get running(): boolean {
		return this.#context !== null;
	}

	/** The browser's own figure for the mic's input delay in seconds, when it gives one. */
	get reportedLatency(): number | undefined {
		const settings = this.#stream?.getAudioTracks()[0]?.getSettings() as MediaTrackSettings & { latency?: number };
		return typeof settings?.latency === 'number' ? settings.latency : undefined;
	}

	/**
	 * Opens the mic. Frames carry device seconds (Date.now() / 1000) in `time`. A `stop` while the
	 * browser still asks for the mic closes it as soon as it opens, and this throws an AbortError.
	 */
	async start(onFrames: (frames: LivePitchFrame[]) => void): Promise<void> {
		this.#onFrames = onFrames;
		if (this.#context || this.#opening) return;
		this.#opening = true;
		const opening = this.#opened;
		try {
			await this.#open();
		} catch (error) {
			// A mic that opened before a later step failed is not left on.
			this.#close();
			throw error;
		} finally {
			this.#opening = false;
		}
		if (opening !== this.#opened) {
			this.#close();
			throw new DOMException('The mic was closed while it opened.', 'AbortError');
		}
	}

	async #open(): Promise<void> {
		const { inputId, channel } = this.#options;
		// Processing meant for calls (echo cancelling, noise removal, automatic gain) bends pitch and level.
		this.#stream = await navigator.mediaDevices.getUserMedia({
			audio: {
				deviceId: inputId ? { exact: inputId } : undefined,
				echoCancellation: false,
				noiseSuppression: false,
				autoGainControl: false,
				channelCount: channel ? { ideal: channel + 1 } : undefined
			}
		});
		const context = new AudioContext({ latencyHint: 'interactive' });
		this.#context = context;
		const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
		try {
			await context.audioWorklet.addModule(url);
		} finally {
			URL.revokeObjectURL(url);
		}
		const node = new AudioWorkletNode(context, 'songbird-tap', {
			numberOfInputs: 1,
			numberOfOutputs: 0,
			processorOptions: { channel: channel ?? 0 }
		});
		this.#node = node;
		this.#detector = new LivePitchDetector({ sampleRate: context.sampleRate });
		this.#zero = 0;
		node.port.onmessage = (event: MessageEvent<{ frame: number; samples: Float32Array }>) => this.#take(event.data);
		context.createMediaStreamSource(this.#stream).connect(node);
		if (context.state === 'suspended') await context.resume();
	}

	stop(): void {
		this.#opened++;
		this.#close();
	}

	#close(): void {
		this.#node?.disconnect();
		this.#stream?.getTracks().forEach((track) => track.stop());
		void this.#context?.close();
		this.#context = null;
		this.#node = null;
		this.#stream = null;
		this.#detector = null;
		this.#onFrames = null;
	}

	/** Device ms of an audio-clock time, through the latest output timestamp. */
	#deviceMs(contextTime: number): number {
		const context = this.#context!;
		const stamp = context.getOutputTimestamp();
		if (stamp.contextTime === undefined || stamp.performanceTime === undefined || stamp.performanceTime === 0)
			return Date.now() - (context.currentTime - contextTime) * 1000;
		return performance.timeOrigin + stamp.performanceTime + (contextTime - stamp.contextTime) * 1000;
	}

	#take({ frame, samples }: { frame: number; samples: Float32Array }): void {
		const context = this.#context;
		const detector = this.#detector;
		if (!context || !detector) return;
		const at = this.#deviceMs(frame / context.sampleRate);
		if (this.#zero === 0) this.#zero = at;
		let sum = 0;
		for (const s of samples) sum += s * s;
		this.#options.onLevel?.(Math.min(1, Math.sqrt(sum / samples.length) * 4));
		for (const listener of this.#listeners) listener({ at, samples });
		if (!this.pitchOn) return;
		const frames = detector.push(samples);
		if (frames.length && this.#onFrames) this.#onFrames(frames.map((f) => ({ ...f, time: (this.#zero + f.time * 1000) / 1000 })));
	}

	/**
	 * Delay check: records while the planned beeps play and returns when each was heard, in device
	 * seconds. `toDeviceSeconds` turns the plan's server seconds into this device's clock.
	 */
	listenForBeeps(plan: BeepPlan, toDeviceSeconds: (serverSeconds: number) => number): Promise<number[]> {
		const from = toDeviceSeconds(plan.times[0]) * 1000 - 300;
		const to = toDeviceSeconds(plan.times[plan.times.length - 1]) * 1000 + plan.length * 1000 + 800;
		return new Promise((resolve) => {
			const blocks: Block[] = [];
			const listener = (block: Block) => {
				if (block.at + 30 >= from) blocks.push(block);
				if (block.at > to) finish();
			};
			const finish = () => {
				this.#listeners.delete(listener);
				clearTimeout(timer);
				if (!blocks.length || !this.#context) return resolve([]);
				const total = blocks.reduce((n, b) => n + b.samples.length, 0);
				const all = new Float32Array(total);
				let offset = 0;
				for (const b of blocks) {
					all.set(b.samples, offset);
					offset += b.samples.length;
				}
				const rate = this.#context.sampleRate;
				resolve(findBeeps(all, rate, plan.hz).map((s) => (blocks[0].at + s * 1000) / 1000));
			};
			this.#listeners.add(listener);
			const timer = setTimeout(finish, Math.max(0, to - Date.now()) + 1500);
		});
	}
}

/** Anything that can carry a mic's numbers to the room: RoomConnection does. */
export interface MicLink {
	send(message: import('#lib/core/room/protocol.ts').ClientMessage): void;
	/** Server ms for a device Date.now() time. */
	toServer(deviceMs: number): number;
}

/**
 * Sends a mic's pitch to the room about ten times a second. Returns a function that stops it.
 * `onFrames` also gets every frame, for a screen that shows the singer's pitch.
 */
export async function streamPitch(input: MicInput, room: MicLink, onFrames?: (frames: LivePitchFrame[]) => void): Promise<() => void> {
	let pending: LivePitchFrame[] = [];
	const flush = () => {
		if (!pending.length) return;
		const message = framesToMessage(input.micId, pending, (s) => room.toServer(s * 1000));
		pending = [];
		if (message) room.send(message);
	};
	await input.start((frames) => {
		pending.push(...frames);
		onFrames?.(frames);
		if (pending.length >= 10) flush();
	});
	const timer = setInterval(flush, 150);
	return () => {
		clearInterval(timer);
		flush();
	};
}

/** How long a delay check waits for the room's beep plan, in ms: our own choice, well past a slow round trip. */
const DELAY_CHECK_ANSWER_MS = 10_000;

/**
 * Runs a delay check for one mic: asks the room for beeps, listens, reports what was heard.
 * Resolves with how many beeps were heard; the room stores the delay on the mic.
 */
export function checkDelay(
	input: MicInput,
	room: MicLink & { onDelayCheck(listener: (check: import('#lib/core/singing/mic-protocol.ts').DelayCheckMessage) => void): () => void },
	onHeard?: (count: number) => void
): Promise<number> {
	return new Promise((resolve) => {
		// A room that never sends the beeps ends the check with none heard, so it can be tried again.
		const timer = setTimeout(() => {
			stop();
			resolve(0);
		}, DELAY_CHECK_ANSWER_MS);
		const stop = room.onDelayCheck(async (check) => {
			if (check.micId !== input.micId) return;
			stop();
			clearTimeout(timer);
			const offset = room.toServer(0);
			const heard = await input.listenForBeeps(check.plan, (serverSeconds) => (serverSeconds * 1000 - offset) / 1000);
			onHeard?.(heard.length);
			room.send({ type: 'delayHeard', micId: input.micId, heard: heard.map((s) => room.toServer(s * 1000) / 1000) });
			resolve(heard.length);
		});
		room.send({ type: 'checkDelay', micId: input.micId });
	});
}
