/**
 * Adapters for the MicMonitor port (src/lib/core/ports.ts): mics through the speakers.
 *
 * - `NativeMicMonitor`: the desktop app's own engine (monitor/, cpal), reached through the Tauri
 *   commands in src-tauri/src/monitor.rs. Only the app's admin window may call them
 *   (src-tauri/capabilities/monitor.json).
 * - `WebAudioMicMonitor`: the same chain built from Web Audio nodes, for an admin page in a
 *   plain browser. It is slower, and its delay is an estimate from the browser's own figures
 *   (AudioContext.baseLatency and outputLatency, MediaTrackSettings.latency on MDN).
 */
import { ECHO_SECONDS, volumeGain, type MicFx, type MonitorMicPlan, type MonitorPlan, type MonitorStatus, type Space } from '#lib/core/sound/mic-fx.ts';
import type { MicMonitor } from '#lib/core/ports.ts';

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

function tauriInvoke(): Invoke | null {
	if (typeof window === 'undefined') return null;
	const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__;
	return internals?.invoke ? internals.invoke.bind(internals) : null;
}

const IDLE: MonitorStatus = { running: false, error: null, output: null, latencyMs: null, underruns: 0, mics: [] };

export class NativeMicMonitor implements MicMonitor {
	readonly id = 'native';
	readonly name = "Songbird's own audio engine";
	readonly #invoke: Invoke;

	constructor(invoke: Invoke) {
		this.#invoke = invoke;
	}

	static available(): boolean {
		return tauriInvoke() !== null;
	}

	apply(plan: MonitorPlan): Promise<void> {
		return this.#invoke('monitor_apply', { config: plan });
	}

	status(): Promise<MonitorStatus> {
		return this.#invoke('monitor_status');
	}

	async outputs(): Promise<string[]> {
		const devices = await this.#invoke<{ outputs: { name: string }[] }>('monitor_devices');
		return devices.outputs.map((device) => device.name);
	}

	testDelay(): Promise<number> {
		return this.#invoke('monitor_test_delay');
	}
}

// ----------------------------------------------------------------------------------------------
// Web Audio fallback.

/** Reverb tail per space in seconds. Our own tuning, near the native Freeverb room sizes. */
const SPACE_SECONDS: Record<Space, number> = { room: 0.7, hall: 1.8, stadium: 3.2 };
const COMPRESSOR: Record<MicFx['compressor'], { threshold: number; ratio: number }> = {
	off: { threshold: 0, ratio: 1 },
	light: { threshold: -18, ratio: 2.5 },
	strong: { threshold: -26, ratio: 5 }
};
/** Howl guard, the same rule as HowlGuard in monitor/src/fx.rs: a narrow loud peak held half a second ducks 6 dB for 3 s. */
const HOWL = { minDb: -30, overNeighboursDb: 25, holdMs: 500, duckMs: 3000, duck: 0.5 };

interface WebChain {
	plan: MonitorMicPlan;
	stream: MediaStream;
	nodes: {
		lowCut: BiquadFilterNode;
		presence: BiquadFilterNode;
		compressor: DynamicsCompressorNode;
		volume: GainNode;
		guard: GainNode;
		reverbSend: GainNode;
		convolver: ConvolverNode;
		echoSend: GainNode;
		delay: DelayNode;
		feedback: GainNode;
		analyser: AnalyserNode;
	};
	space: Space | null;
	loudSince: number | null;
	duckedUntil: number;
	howls: number;
	inputLatency: number;
}

function impulse(context: AudioContext, seconds: number): AudioBuffer {
	const length = Math.round(context.sampleRate * seconds);
	const buffer = context.createBuffer(2, length, context.sampleRate);
	for (let c = 0; c < 2; c++) {
		const data = buffer.getChannelData(c);
		for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
	}
	return buffer;
}

export class WebAudioMicMonitor implements MicMonitor {
	readonly id = 'web-audio';
	readonly name = 'Browser audio (slower)';
	#context: AudioContext | null = null;
	#chains = new Map<string, WebChain>();
	#shape = '';
	#howlGuard = true;
	#output: string | null = null;
	#error: string | null = null;
	#timer: ReturnType<typeof setInterval> | null = null;

	static available(): boolean {
		return typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && 'AudioContext' in window;
	}

	async apply(plan: MonitorPlan): Promise<void> {
		this.#howlGuard = plan.howlGuard;
		const shape = JSON.stringify([plan.enabled, plan.output, plan.mics.map((m) => [m.id, m.input, m.channel])]);
		if (shape !== this.#shape) {
			this.#shape = shape;
			await this.#stop();
			if (plan.enabled) await this.#start(plan);
		}
		for (const mic of plan.mics) {
			const chain = this.#chains.get(mic.id);
			if (chain) this.#set(chain, mic);
		}
	}

	async status(): Promise<MonitorStatus> {
		const context = this.#context;
		if (!context) return { ...IDLE, error: this.#error };
		const chains = [...this.#chains.values()];
		const input = Math.max(0, ...chains.map((c) => c.inputLatency));
		const outputLatency = (context as AudioContext & { outputLatency?: number }).outputLatency ?? 0;
		return {
			running: context.state === 'running',
			error: this.#error,
			output: this.#output,
			latencyMs: (context.baseLatency + outputLatency + input) * 1000,
			underruns: 0,
			mics: chains.map((chain) => ({ id: chain.plan.id, input: chain.plan.input, levelDb: this.#level(chain), howls: chain.howls }))
		};
	}

	async outputs(): Promise<string[]> {
		if (!navigator.mediaDevices?.enumerateDevices) return [];
		const devices = await navigator.mediaDevices.enumerateDevices();
		return devices.filter((d) => d.kind === 'audiooutput' && d.label && d.deviceId !== 'default').map((d) => d.label);
	}

	async testDelay(): Promise<number> {
		const status = await this.status();
		if (status.latencyMs === null) throw new Error('Turn mics on first.');
		return status.latencyMs;
	}

	async #start(plan: MonitorPlan) {
		this.#error = null;
		const context = new AudioContext({ latencyHint: 'interactive' });
		this.#context = context;
		try {
			const devices = await navigator.mediaDevices.enumerateDevices();
			if (plan.output) {
				const sink = devices.find((d) => d.kind === 'audiooutput' && d.label === plan.output);
				const settable = context as AudioContext & { setSinkId?: (id: string) => Promise<void> };
				if (sink && settable.setSinkId) await settable.setSinkId(sink.deviceId);
			}
			this.#output = plan.output;
			for (const mic of plan.mics) {
				const device = devices.find((d) => d.kind === 'audioinput' && mic.input !== null && d.label === mic.input);
				const stream = await navigator.mediaDevices.getUserMedia({
					audio: {
						deviceId: device ? { exact: device.deviceId } : undefined,
						echoCancellation: false,
						noiseSuppression: false,
						autoGainControl: false,
						channelCount: { ideal: mic.channel + 1 }
					}
				});
				this.#chains.set(mic.id, this.#build(context, mic, stream));
			}
			await context.resume();
			this.#timer = setInterval(() => this.#guard(), 100);
		} catch (error) {
			this.#error = error instanceof Error ? error.message : String(error);
			await this.#stop();
			throw error;
		}
	}

	#build(context: AudioContext, plan: MonitorMicPlan, stream: MediaStream): WebChain {
		const source = context.createMediaStreamSource(stream);
		const split = context.createChannelSplitter(Math.max(1, source.channelCount));
		source.connect(split);
		const lowCut = new BiquadFilterNode(context, { type: 'highpass', Q: 0.707 });
		const presence = new BiquadFilterNode(context, { type: 'peaking', frequency: 3500, Q: 0.8 });
		const compressor = new DynamicsCompressorNode(context, { attack: 0.005, release: 0.12, knee: 6 });
		const volume = new GainNode(context);
		const guard = new GainNode(context);
		const reverbSend = new GainNode(context);
		const convolver = new ConvolverNode(context);
		const echoSend = new GainNode(context);
		const delay = new DelayNode(context, { maxDelayTime: 1 });
		const feedback = new GainNode(context, { gain: 0.35 });
		const analyser = new AnalyserNode(context, { fftSize: 2048, smoothingTimeConstant: 0 });
		const channel = Math.min(plan.channel, split.numberOfOutputs - 1);
		split.connect(lowCut, channel);
		lowCut.connect(presence).connect(compressor).connect(volume).connect(guard);
		guard.connect(analyser);
		guard.connect(context.destination);
		guard.connect(reverbSend).connect(convolver).connect(context.destination);
		guard.connect(echoSend).connect(delay).connect(context.destination);
		delay.connect(feedback).connect(delay);
		const settings = stream.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined;
		const latency = settings?.latency ?? 0.01;
		const chain: WebChain = {
			plan,
			stream,
			nodes: { lowCut, presence, compressor, volume, guard, reverbSend, convolver, echoSend, delay, feedback, analyser },
			space: null,
			loudSince: null,
			duckedUntil: 0,
			howls: 0,
			inputLatency: latency
		};
		this.#set(chain, plan);
		return chain;
	}

	#set(chain: WebChain, plan: MonitorMicPlan) {
		const context = this.#context;
		if (!context) return;
		const { fx } = plan;
		const n = chain.nodes;
		const now = context.currentTime;
		chain.plan = plan;
		n.lowCut.frequency.setTargetAtTime(fx.lowCut ? 100 : 10, now, 0.02);
		n.presence.gain.setTargetAtTime(fx.presence ? 3 : 0, now, 0.02);
		n.compressor.threshold.setTargetAtTime(COMPRESSOR[fx.compressor].threshold, now, 0.02);
		n.compressor.ratio.setTargetAtTime(COMPRESSOR[fx.compressor].ratio, now, 0.02);
		n.volume.gain.setTargetAtTime(volumeGain(fx.volume), now, 0.02);
		n.reverbSend.gain.setTargetAtTime((fx.reverb / 100) * 0.5, now, 0.02);
		n.echoSend.gain.setTargetAtTime((fx.echo / 100) * 0.6, now, 0.02);
		n.delay.delayTime.setTargetAtTime(ECHO_SECONDS[fx.echoSpeed], now, 0.02);
		if (chain.space !== fx.space) {
			chain.space = fx.space;
			n.convolver.buffer = impulse(context, SPACE_SECONDS[fx.space]);
		}
	}

	#level(chain: WebChain): number {
		const data = new Float32Array(chain.nodes.analyser.fftSize);
		chain.nodes.analyser.getFloatTimeDomainData(data);
		let sum = 0;
		for (const x of data) sum += x * x;
		return Math.max(-90, 10 * Math.log10(sum / data.length || 1e-9));
	}

	#guard() {
		const context = this.#context;
		if (!context) return;
		const now = performance.now();
		for (const chain of this.#chains.values()) {
			const n = chain.nodes;
			if (now < chain.duckedUntil) continue;
			n.guard.gain.setTargetAtTime(1, context.currentTime, 0.1);
			if (!this.#howlGuard) {
				chain.loudSince = null;
				continue;
			}
			const bins = new Float32Array(n.analyser.frequencyBinCount);
			n.analyser.getFloatFrequencyData(bins);
			let peak = 0;
			for (let i = 1; i < bins.length; i++) if (bins[i] > bins[peak]) peak = i;
			const around = [peak - 8, peak - 6, peak + 6, peak + 8].filter((i) => i > 0 && i < bins.length).map((i) => bins[i]);
			const neighbours = around.length ? around.reduce((a, b) => a + b, 0) / around.length : bins[peak];
			const howling = bins[peak] > HOWL.minDb && bins[peak] - neighbours > HOWL.overNeighboursDb;
			if (!howling) chain.loudSince = null;
			else if (chain.loudSince === null) chain.loudSince = now;
			else if (now - chain.loudSince >= HOWL.holdMs) {
				chain.loudSince = null;
				chain.duckedUntil = now + HOWL.duckMs;
				chain.howls += 1;
				n.guard.gain.setTargetAtTime(HOWL.duck, context.currentTime, 0.01);
			}
		}
	}

	async #stop() {
		if (this.#timer) clearInterval(this.#timer);
		this.#timer = null;
		for (const chain of this.#chains.values()) for (const track of chain.stream.getTracks()) track.stop();
		this.#chains.clear();
		const context = this.#context;
		this.#context = null;
		if (context) await context.close().catch(() => {});
	}
}

/** The best monitor this page can use: the native engine in the desktop app, else Web Audio, else none. */
export function pickMicMonitor(): MicMonitor | null {
	const invoke = tauriInvoke();
	if (invoke) return new NativeMicMonitor(invoke);
	if (WebAudioMicMonitor.available()) return new WebAudioMicMonitor();
	return null;
}
