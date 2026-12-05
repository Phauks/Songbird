/**
 * The MicMonitor port's adapter (src/lib/core/ports.ts): mics through the speakers.
 *
 * `WebAudioMicMonitor` builds the effects chain from Web Audio nodes on the host page. Its delay
 * is an estimate from the browser's own figures (AudioContext.baseLatency and outputLatency,
 * MediaTrackSettings.latency on MDN).
 *
 * Each mic runs, in order (approved "New sound controls" mockups, Trevor 2026-12-05,
 * https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro#page-soundcontrols): Input level, Cut rumble,
 * Automatic mute, Bass, Treble, Clearer voice, Softer S sounds, the feedback guard's cuts, Evening
 * out, the fader and the guard's turn-down, then reverb and echo alongside. Every mic then meets
 * on one bus, then Speaker tone (talk-over.ts, the same Bass and Treble as the songs on the
 * Soundstage), with the Safety limiter last, before the speakers. Every step can be switched off.
 */
import {
	CUT,
	ECHO_SECONDS,
	TONE_HZ,
	cutFeedback,
	volumeGain,
	type MicFx,
	type MicMeter,
	type MonitorMicPlan,
	type MonitorPlan,
	type MonitorStatus,
	type Space
} from '#lib/core/sound/mic-fx.ts';
import type { DynamicsKind, DynamicsMessage } from '#lib/core/sound/dynamics.ts';
import { SPEAKER_TONE_HZ, type SpeakerTone } from '#lib/core/sound/talk-over.ts';
import type { MicMonitor } from '#lib/core/ports.ts';
import dynamicsUrl from './mic-dynamics.worklet.ts?worker&url';

const IDLE: MonitorStatus = { running: false, error: null, output: null, latencyMs: null, underruns: 0, mics: [] };

/** Reverb tail per space in seconds. Our own tuning, near Freeverb's room sizes. */
const SPACE_SECONDS: Record<Space, number> = { room: 0.7, hall: 1.8, stadium: 3.2 };
const COMPRESSOR: Record<MicFx['compressor'], { threshold: number; ratio: number }> = {
	off: { threshold: 0, ratio: 1 },
	light: { threshold: -18, ratio: 2.5 },
	strong: { threshold: -26, ratio: 5 }
};
/**
 * Feedback guard: a narrow loud peak held half a second gets a cut at its note (mic-fx.ts
 * cutFeedback); when that is not enough the mic is turned down 6 dB for 3 s (our own rule).
 */
const HOWL = { minDb: -30, overNeighboursDb: 25, holdMs: 500, duckMs: 3000, duck: 0.5, settleMs: 600 };
/** The Safety limiter: the same settings as the song limiter on the Soundstage (stem-player.ts). */
const LIMITER = { threshold: -1, ratio: 20, attack: 0.001, release: 0.1, knee: 0 };

interface WebChain {
	plan: MonitorMicPlan;
	stream: MediaStream;
	nodes: {
		raw: AnalyserNode;
		input: GainNode;
		lowCut: BiquadFilterNode;
		gate: AudioWorkletNode | null;
		bass: BiquadFilterNode;
		treble: BiquadFilterNode;
		presence: BiquadFilterNode;
		deEss: AudioWorkletNode | null;
		cuts: BiquadFilterNode[];
		compressor: DynamicsCompressorNode;
		volume: GainNode;
		guard: GainNode;
		reverbSend: GainNode;
		convolver: ConvolverNode;
		echoSend: GainNode;
		delay: DelayNode;
		feedback: GainNode;
		/** After Input level, for the meter and Set level. */
		meter: AnalyserNode;
		/** After the guard, for spotting feedback. */
		analyser: AnalyserNode;
	};
	space: Space | null;
	loudSince: number | null;
	duckedUntil: number;
	howls: number;
	/** The notes the guard cut, in Hz. */
	cuts: number[];
	gateOn: boolean | null;
	deEssOn: boolean | null;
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

/** Loudness (RMS) and highest sample of what an analyser holds now, in dBFS. */
function readLevel(analyser: AnalyserNode, data: Float32Array<ArrayBuffer>): { levelDb: number; peakDb: number } {
	analyser.getFloatTimeDomainData(data);
	let sum = 0;
	let peak = 0;
	for (const x of data) {
		sum += x * x;
		const a = Math.abs(x);
		if (a > peak) peak = a;
	}
	return { levelDb: Math.max(-90, 10 * Math.log10(sum / data.length || 1e-9)), peakDb: Math.max(-90, 20 * Math.log10(peak || 1e-9)) };
}

export class WebAudioMicMonitor implements MicMonitor {
	readonly id = 'web-audio';
	readonly name = 'Browser audio (slower)';
	#context: AudioContext | null = null;
	#chains = new Map<string, WebChain>();
	#shape = '';
	#howlGuard = true;
	#limiterOn: boolean | null = null;
	#bus: GainNode | null = null;
	/** Speaker tone's two shelves, after the bus; at 0 dB they change nothing. */
	#tone: { bass: BiquadFilterNode; treble: BiquadFilterNode } | null = null;
	#limiter: DynamicsCompressorNode | null = null;
	#output: string | null = null;
	#error: string | null = null;
	#timer: ReturnType<typeof setInterval> | null = null;
	#scratch = new Float32Array(2048);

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
		this.#route(plan.limiter);
		this.#setTone(plan.tone);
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
			mics: chains.map((chain) => ({
				id: chain.plan.id,
				input: chain.plan.input,
				levelDb: readLevel(chain.nodes.analyser, this.#scratch).levelDb,
				howls: chain.howls,
				cuts: chain.cuts.length
			}))
		};
	}

	meters(): MicMeter[] {
		if (!this.#context) return [];
		return [...this.#chains.values()].map((chain) => {
			const after = readLevel(chain.nodes.meter, this.#scratch);
			const raw = readLevel(chain.nodes.raw, this.#scratch);
			return { id: chain.plan.id, levelDb: after.levelDb, peakDb: after.peakDb, rawPeakDb: raw.peakDb };
		});
	}

	clearCuts(): void {
		const context = this.#context;
		if (!context) return;
		for (const chain of this.#chains.values()) {
			chain.cuts = [];
			for (const cut of chain.nodes.cuts) cut.gain.setTargetAtTime(0, context.currentTime, 0.05);
		}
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
			this.#bus = new GainNode(context);
			this.#tone = {
				bass: new BiquadFilterNode(context, { type: 'lowshelf', frequency: SPEAKER_TONE_HZ.bass, gain: 0 }),
				treble: new BiquadFilterNode(context, { type: 'highshelf', frequency: SPEAKER_TONE_HZ.treble, gain: 0 })
			};
			this.#bus.connect(this.#tone.bass).connect(this.#tone.treble);
			this.#limiter = new DynamicsCompressorNode(context, LIMITER);
			this.#limiterOn = null;
			// Automatic mute and Softer S sounds run in a worklet; without one the other steps still play.
			let dynamics = true;
			try {
				await context.audioWorklet.addModule(dynamicsUrl);
			} catch {
				dynamics = false;
			}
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
				this.#chains.set(mic.id, this.#build(context, mic, stream, dynamics));
			}
			await context.resume();
			this.#timer = setInterval(() => this.#guard(), 100);
		} catch (error) {
			this.#error = error instanceof Error ? error.message : String(error);
			await this.#stop();
			throw error;
		}
	}

	/** Puts the Safety limiter between the mics' bus (after Speaker tone) and the speakers, or takes it out. */
	#route(limiter: boolean) {
		const context = this.#context;
		const last = this.#tone?.treble;
		if (!context || !last || !this.#limiter || this.#limiterOn === limiter) return;
		this.#limiterOn = limiter;
		last.disconnect();
		this.#limiter.disconnect();
		if (limiter) last.connect(this.#limiter).connect(context.destination);
		else last.connect(context.destination);
	}

	#setTone(tone: SpeakerTone) {
		const context = this.#context;
		if (!context || !this.#tone) return;
		this.#tone.bass.gain.setTargetAtTime(tone.bass, context.currentTime, 0.05);
		this.#tone.treble.gain.setTargetAtTime(tone.treble, context.currentTime, 0.05);
	}

	#dynamics(context: AudioContext, kind: DynamicsKind): AudioWorkletNode {
		return new AudioWorkletNode(context, 'songbird-mic-dynamics', {
			numberOfInputs: 1,
			numberOfOutputs: 1,
			outputChannelCount: [1],
			processorOptions: { kind }
		});
	}

	#build(context: AudioContext, plan: MonitorMicPlan, stream: MediaStream, dynamics: boolean): WebChain {
		const bus = this.#bus as GainNode;
		const source = context.createMediaStreamSource(stream);
		const split = context.createChannelSplitter(Math.max(1, source.channelCount));
		source.connect(split);
		const raw = new AnalyserNode(context, { fftSize: 2048, smoothingTimeConstant: 0 });
		const input = new GainNode(context);
		const meter = new AnalyserNode(context, { fftSize: 2048, smoothingTimeConstant: 0 });
		const lowCut = new BiquadFilterNode(context, { type: 'highpass', Q: 0.707 });
		const gate = dynamics ? this.#dynamics(context, 'gate') : null;
		const bass = new BiquadFilterNode(context, { type: 'lowshelf', frequency: TONE_HZ.bass });
		const treble = new BiquadFilterNode(context, { type: 'highshelf', frequency: TONE_HZ.treble });
		const presence = new BiquadFilterNode(context, { type: 'peaking', frequency: 3500, Q: 0.8 });
		const deEss = dynamics ? this.#dynamics(context, 'deEss') : null;
		const cuts = Array.from({ length: CUT.max }, () => new BiquadFilterNode(context, { type: 'peaking', frequency: 1000, Q: CUT.q, gain: 0 }));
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
		split.connect(raw, channel);
		split.connect(input, channel);
		input.connect(meter);
		// Input level, Cut rumble, Automatic mute, Bass, Treble, Clearer voice, Softer S sounds, cuts, Evening out.
		const steps: AudioNode[] = [input, lowCut, ...(gate ? [gate] : []), bass, treble, presence, ...(deEss ? [deEss] : []), ...cuts, compressor, volume, guard];
		for (let i = 0; i < steps.length - 1; i++) steps[i].connect(steps[i + 1]);
		guard.connect(analyser);
		guard.connect(bus);
		guard.connect(reverbSend).connect(convolver).connect(bus);
		guard.connect(echoSend).connect(delay).connect(bus);
		delay.connect(feedback).connect(delay);
		const settings = stream.getAudioTracks()[0]?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined;
		const latency = settings?.latency ?? 0.01;
		const chain: WebChain = {
			plan,
			stream,
			nodes: { raw, input, lowCut, gate, bass, treble, presence, deEss, cuts, compressor, volume, guard, reverbSend, convolver, echoSend, delay, feedback, meter, analyser },
			space: null,
			loudSince: null,
			duckedUntil: 0,
			howls: 0,
			cuts: [],
			gateOn: null,
			deEssOn: null,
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
		n.input.gain.setTargetAtTime(10 ** (fx.input / 20), now, 0.02);
		n.lowCut.frequency.setTargetAtTime(fx.lowCut ? 100 : 10, now, 0.02);
		n.bass.gain.setTargetAtTime(fx.bass, now, 0.02);
		n.treble.gain.setTargetAtTime(fx.treble, now, 0.02);
		n.presence.gain.setTargetAtTime(fx.presence ? 3 : 0, now, 0.02);
		n.compressor.threshold.setTargetAtTime(COMPRESSOR[fx.compressor].threshold, now, 0.02);
		n.compressor.ratio.setTargetAtTime(COMPRESSOR[fx.compressor].ratio, now, 0.02);
		n.volume.gain.setTargetAtTime(volumeGain(fx.volume), now, 0.02);
		n.reverbSend.gain.setTargetAtTime((fx.reverb / 100) * 0.5, now, 0.02);
		n.echoSend.gain.setTargetAtTime((fx.echo / 100) * 0.6, now, 0.02);
		n.delay.delayTime.setTargetAtTime(ECHO_SECONDS[fx.echoSpeed], now, 0.02);
		if (n.gate && chain.gateOn !== fx.gate) {
			chain.gateOn = fx.gate;
			n.gate.port.postMessage({ on: fx.gate } satisfies DynamicsMessage);
		}
		if (n.deEss && chain.deEssOn !== fx.deEss) {
			chain.deEssOn = fx.deEss;
			n.deEss.port.postMessage({ on: fx.deEss } satisfies DynamicsMessage);
		}
		if (chain.space !== fx.space) {
			chain.space = fx.space;
			n.convolver.buffer = impulse(context, SPACE_SECONDS[fx.space]);
		}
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
				chain.howls += 1;
				const hz = (peak * context.sampleRate) / n.analyser.fftSize;
				const step = cutFeedback(chain.cuts, hz);
				if (step.duck) {
					chain.duckedUntil = now + HOWL.duckMs;
					n.guard.gain.setTargetAtTime(HOWL.duck, context.currentTime, 0.01);
				} else {
					const cut = n.cuts[step.cuts.length - 1];
					chain.cuts = step.cuts;
					cut.frequency.setValueAtTime(hz, context.currentTime);
					cut.gain.setTargetAtTime(CUT.gainDb, context.currentTime, 0.01);
					// Give the cut a moment to work before listening again.
					chain.duckedUntil = now + HOWL.settleMs;
				}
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
		this.#bus = null;
		this.#tone = null;
		this.#limiter = null;
		this.#limiterOn = null;
		if (context) await context.close().catch(() => {});
	}
}

/** The monitor this page can use: Web Audio, or none when the browser lacks it. */
export function pickMicMonitor(): MicMonitor | null {
	if (WebAudioMicMonitor.available()) return new WebAudioMicMonitor();
	return null;
}
