/**
 * Mics through the speakers: the settings, the effect presets, and the plan the mic monitor
 * runs (Web Audio on the host page, src/lib/client/mic-monitor.ts). From the approved Sound
 * controls mockups (2026-12-03, https://claude.ai/artifact/SHYVtxKNYqwqQyFww1HLx8).
 *
 * Every step can be switched off (Trevor, 2026-12-03): monitoring itself, the howl guard, each
 * effect (the Dry preset turns them all off), the compressor, the rumble cut and the presence lift.
 * Phone mics are never played: they send pitch numbers only, never sound.
 */
import { masterShare } from './master.ts';
import type { Mic, MixSettings } from '../room/queue.ts';
import { DEFAULT_DUCK, FLAT_TONE, parseDuck, type DuckSettings, type SpeakerTone } from './talk-over.ts';

export const SPACES = ['room', 'hall', 'stadium'] as const;
export type Space = (typeof SPACES)[number];
export const ECHO_SPEEDS = ['quick', 'medium', 'slow'] as const;
export type EchoSpeed = (typeof ECHO_SPEEDS)[number];
export const COMPRESSION = ['off', 'light', 'strong'] as const;
export type Compression = (typeof COMPRESSION)[number];
export const PRESETS = ['dry', 'room', 'hall', 'stadium', 'echo'] as const;
export type Preset = (typeof PRESETS)[number];

/** One mic's effects. */
export interface MicFx {
	/** The last preset picked, or 'custom' once fine tune changed it. */
	preset: Preset | 'custom';
	/** 0 to 100. Mics 1 and 2 use the mixer's Mic 1 and Mic 2 faders instead. */
	volume: number;
	/** 0 to 100. */
	reverb: number;
	space: Space;
	/** 0 to 100. */
	echo: number;
	echoSpeed: EchoSpeed;
	compressor: Compression;
	lowCut: boolean;
	presence: boolean;
	/**
	 * Input level in dB, INPUT_DB.min to INPUT_DB.max: the gain (trim) before every other step, set by
	 * hand or by Set level. 0 leaves the mic as the browser hands it over.
	 */
	input: number;
	/** Automatic mute (a noise gate): silences the mic while no one sings into it. */
	gate: boolean;
	/** Bass and Treble in dB, -TONE_DB to +TONE_DB; 0 changes nothing. */
	bass: number;
	treble: number;
	/** Softer S sounds (a de-esser). */
	deEss: boolean;
}

/**
 * Input level range in dB. Our own range: wide enough to bring a quiet dynamic mic up or a hot
 * interface down, small enough that a wrong value can't blast the room.
 */
export const INPUT_DB = { min: -20, max: 20 } as const;
/** Bass and Treble go this far each way, in dB. Our own limit, gentler than a karaoke mixer's knobs. */
export const TONE_DB = 6;
/** Where Bass and Treble act: a low shelf and a high shelf (our own picks for a voice). */
export const TONE_HZ = { bass: 120, treble: 6000 } as const;

/** What each preset sets; compressor, low cut and presence are left as they are. Our own tuning. */
export const PRESET_FX: Record<Preset, Pick<MicFx, 'reverb' | 'space' | 'echo' | 'echoSpeed'>> = {
	dry: { reverb: 0, space: 'room', echo: 0, echoSpeed: 'medium' },
	room: { reverb: 20, space: 'room', echo: 0, echoSpeed: 'medium' },
	hall: { reverb: 35, space: 'hall', echo: 0, echoSpeed: 'medium' },
	stadium: { reverb: 45, space: 'stadium', echo: 15, echoSpeed: 'slow' },
	echo: { reverb: 10, space: 'room', echo: 35, echoSpeed: 'medium' }
};

export const DEFAULT_MIC_FX: MicFx = {
	preset: 'room',
	volume: 70,
	...PRESET_FX.room,
	compressor: 'light',
	lowCut: true,
	presence: false,
	input: 0,
	gate: false,
	bass: 0,
	treble: 0,
	deEss: false
};

export interface MicMonitorSettings {
	/** "Play mics through speakers". Off until the host accepts the first-time tip. */
	on: boolean;
	/** The first-time tip was shown and accepted. */
	tipSeen: boolean;
	/** Output device name; null plays from the same place as the music. */
	output: string | null;
	howlGuard: boolean;
	/** Safety limiter after every mic and its reverb and echo: stops sudden loud sounds. */
	limiter: boolean;
	/**
	 * The one host screen that plays the mics: the device id of the screen that last turned them on.
	 * Other host screens (a second laptop, a phone) never open their own mics, so two screens never
	 * play at once.
	 */
	player: string | null;
	/** Effects per mic id; a mic without an entry uses DEFAULT_MIC_FX. */
	fx: Record<string, MicFx>;
	/** Lower music for speech (talk-over.ts). */
	duck: DuckSettings;
}

export const DEFAULT_MIC_MONITOR: MicMonitorSettings = { on: false, tipSeen: false, output: null, howlGuard: true, limiter: true, player: null, fx: {}, duck: DEFAULT_DUCK };

/** A change to the mic settings from the admin: per-mic effect changes are partial. */
export type MicMonitorChange = Partial<Omit<MicMonitorSettings, 'fx' | 'duck'>> & { fx?: Record<string, Partial<MicFx>>; duck?: Partial<DuckSettings> };

export const MAX_MIC_FX = 16;

/** One mic's effects, with defaults for anything not set. */
export function fxFor(settings: MicMonitorSettings, micId: string): MicFx {
	return { ...DEFAULT_MIC_FX, ...settings.fx[micId] };
}

/** The change that picks a preset for one mic. */
export function presetChange(preset: Preset): Partial<MicFx> {
	return { preset, ...PRESET_FX[preset] };
}

/** Fine-tune changes mark the mic's effects as custom, unless they put a preset back exactly. */
export function fineTuneChange(current: MicFx, change: Partial<MicFx>): Partial<MicFx> {
	const next = { ...current, ...change };
	const match = PRESETS.find((preset) =>
		(Object.keys(PRESET_FX[preset]) as (keyof (typeof PRESET_FX)[Preset])[]).every((key) => PRESET_FX[preset][key] === next[key])
	);
	return { ...change, preset: match ?? 'custom' };
}

/** Applies an admin change. Unchanged mics keep their entries. */
export function changeMicMonitor(settings: MicMonitorSettings, change: MicMonitorChange): MicMonitorSettings {
	const { fx: fxChange, duck, ...rest } = change;
	const fx = { ...settings.fx };
	for (const [id, partial] of Object.entries(fxChange ?? {})) fx[id] = { ...fxFor(settings, id), ...partial };
	const ids = Object.keys(fx);
	// Keep the newest entries if something sends too many.
	for (const id of ids.slice(0, Math.max(0, ids.length - MAX_MIC_FX))) delete fx[id];
	return { ...settings, ...rest, fx, duck: duck ? { ...settings.duck, ...duck } : settings.duck };
}

function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
	return typeof value === 'string' && (list as readonly string[]).includes(value);
}

const level = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;

/** Checks one mic's effect change. A bad value refuses the whole change (null). */
export function parseMicFx(value: unknown): Partial<MicFx> | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<MicFx> = {};
	if ('preset' in input) {
		if (!oneOf([...PRESETS, 'custom'] as const, input.preset)) return null;
		out.preset = input.preset;
	}
	for (const key of ['volume', 'reverb', 'echo'] as const)
		if (key in input) {
			if (!level(input[key])) return null;
			out[key] = Math.round(input[key] as number);
		}
	if ('space' in input) {
		if (!oneOf(SPACES, input.space)) return null;
		out.space = input.space;
	}
	if ('echoSpeed' in input) {
		if (!oneOf(ECHO_SPEEDS, input.echoSpeed)) return null;
		out.echoSpeed = input.echoSpeed;
	}
	if ('compressor' in input) {
		if (!oneOf(COMPRESSION, input.compressor)) return null;
		out.compressor = input.compressor;
	}
	if ('input' in input) {
		const value = input.input;
		if (typeof value !== 'number' || !Number.isFinite(value) || value < INPUT_DB.min || value > INPUT_DB.max) return null;
		out.input = Math.round(value);
	}
	for (const key of ['bass', 'treble'] as const)
		if (key in input) {
			const value = input[key];
			if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > TONE_DB) return null;
			out[key] = Math.round(value);
		}
	for (const key of ['lowCut', 'presence', 'gate', 'deEss'] as const)
		if (key in input) {
			if (typeof input[key] !== 'boolean') return null;
			out[key] = input[key] as boolean;
		}
	return out;
}

/** Checks a change to the mic settings. Returns null when it holds a bad value or nothing at all. */
export function parseMicMonitorChange(value: unknown): MicMonitorChange | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	const out: MicMonitorChange = {};
	for (const key of ['on', 'tipSeen', 'howlGuard', 'limiter'] as const)
		if (key in input) {
			if (typeof input[key] !== 'boolean') return null;
			out[key] = input[key] as boolean;
		}
	if ('output' in input) {
		const output = input.output;
		if (output !== null && (typeof output !== 'string' || output.length === 0 || output.length > 200)) return null;
		out.output = output as string | null;
	}
	if ('player' in input) {
		const player = input.player;
		if (player !== null && (typeof player !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(player))) return null;
		out.player = player as string | null;
	}
	if ('duck' in input) {
		const duck = parseDuck(input.duck);
		if (!duck) return null;
		out.duck = duck;
	}
	if ('fx' in input) {
		const fx = input.fx;
		if (typeof fx !== 'object' || fx === null || Array.isArray(fx)) return null;
		const entries = Object.entries(fx);
		if (entries.length > MAX_MIC_FX) return null;
		out.fx = {};
		for (const [id, change] of entries) {
			if (id.length === 0 || id.length > 64) return null;
			const parsed = parseMicFx(change);
			if (!parsed) return null;
			out.fx[id] = parsed;
		}
	}
	return Object.keys(out).length ? out : null;
}

/** Reads saved settings, keeping every valid part. */
export function upgradeMicMonitor(saved: unknown): MicMonitorSettings {
	let settings: MicMonitorSettings = { ...DEFAULT_MIC_MONITOR, fx: {}, duck: { ...DEFAULT_DUCK } };
	if (typeof saved !== 'object' || saved === null) return settings;
	for (const [key, value] of Object.entries(saved)) {
		if (key === 'fx' && typeof value === 'object' && value !== null)
			for (const [id, fx] of Object.entries(value)) {
				const parsed = parseMicMonitorChange({ fx: { [id]: fx } });
				if (parsed) settings = changeMicMonitor(settings, parsed);
			}
		else {
			const parsed = parseMicMonitorChange({ [key]: value });
			if (parsed) settings = changeMicMonitor(settings, parsed);
		}
	}
	return settings;
}

/** True when this host screen (its device id) is the one that plays the mics. */
export function playsHere(settings: Pick<MicMonitorSettings, 'on' | 'player'>, screen: string): boolean {
	return settings.on && settings.player !== null && settings.player === screen;
}

/** A mic's volume: Mics 1 and 2 follow the mixer's faders, others their own setting. */
export function micVolume(mic: Pick<Mic, 'id'>, mix: Pick<MixSettings, 'mic1' | 'mic2'>, settings: MicMonitorSettings): number {
	if (mic.id === 'mic1') return mix.mic1;
	if (mic.id === 'mic2') return mix.mic2;
	return fxFor(settings, mic.id).volume;
}

// ----------------------------------------------------------------------------------------------
// The plan a monitor runs.

export interface MonitorMicPlan {
	id: string;
	/** Input device name (the browser's label for Mic.deviceId), or null for the default input. */
	input: string | null;
	channel: number;
	fx: Omit<MicFx, 'preset'>;
}

export interface MonitorPlan {
	enabled: boolean;
	output: string | null;
	howlGuard: boolean;
	limiter: boolean;
	/** Speaker tone on everything the mics play (talk-over.ts). */
	tone: SpeakerTone;
	mics: MonitorMicPlan[];
}

/**
 * What the monitor should be doing for this room. Only wired mics are played; `labels` maps the
 * browser's device ids to their names.
 */
export function monitorPlan(
	mics: readonly Mic[],
	mix: Pick<MixSettings, 'mic1' | 'mic2' | 'muted'> & Partial<Pick<MixSettings, 'master'>>,
	settings: MicMonitorSettings,
	labels: Readonly<Record<string, string>> = {},
	tone: SpeakerTone = FLAT_TONE
): MonitorPlan {
	const wired = mics.filter((mic) => mic.kind === 'wired');
	return {
		enabled: settings.on && wired.length > 0,
		output: settings.output,
		howlGuard: settings.howlGuard,
		limiter: settings.limiter,
		tone,
		mics: wired.map((mic) => {
			const { preset: _preset, ...fx } = fxFor(settings, mic.id);
			return {
				id: mic.id,
				input: (mic.deviceId && labels[mic.deviceId]) || null,
				channel: mic.channel ?? 0,
				// A muted mic keeps its level for when it comes back (mixer mockup, 2026-12-04); the
				// master volume turns every mic down with the song.
				fx: { ...fx, volume: mix.muted.includes(mic.id) ? 0 : Math.round(micVolume(mic, mix, settings) * masterShare(mix)) }
			};
		})
	};
}

// ----------------------------------------------------------------------------------------------
// What the admin says about a running monitor.

/** Delay the admin warns about, in ms. Our own line, from the proposal's budget of about 20 ms. */
export const SLOW_MONITOR_MS = 30;

export interface MonitorStatus {
	running: boolean;
	error: string | null;
	output: string | null;
	latencyMs: number | null;
	underruns: number;
	mics: { id: string; input: string | null; levelDb: number; howls: number; cuts: number }[];
}

/** One mic's sound now, read many times a second for its meter (MicMonitor.meters). */
export interface MicMeter {
	id: string;
	/** Loudness after Input level, before the fader, in dBFS. */
	levelDb: number;
	/** Highest sample after Input level, in dBFS. */
	peakDb: number;
	/** Highest sample as the browser hands it over, before Input level, in dBFS. */
	rawPeakDb: number;
}

/** The mic ids whose howl count went up between two status reads. */
export function newHowls(before: MonitorStatus | null, after: MonitorStatus): string[] {
	return after.mics
		.filter((mic) => mic.howls > (before?.mics.find((old) => old.id === mic.id)?.howls ?? 0))
		.map((mic) => mic.id);
}

// ----------------------------------------------------------------------------------------------
// Input level, the meter and Set level.

/** The meter runs from METER_FLOOR_DB (empty) to 0 dBFS (full). Our own range. */
export const METER_FLOOR_DB = -60;

/** A level in dBFS as a share of the meter, 0 to 100. */
export function meterShare(db: number): number {
	if (!Number.isFinite(db)) return 0;
	return Math.round(Math.max(0, Math.min(1, (db - METER_FLOOR_DB) / -METER_FLOOR_DB)) * 1000) / 10;
}

/** Peaks at or above this, after Input level, light the clip light: the same -1 dB ceiling as songs (sound.ts). */
export const CLIP_DB = -1;
/**
 * Peaks at or above this before Input level mean the sound already clipped before it reached
 * Songbird: only the gain knob on the mic or interface can fix that. Our own line, just under full scale.
 */
export const RAW_CLIP_DB = -0.5;
/** The clip light stays lit this long after a peak, in ms, so a short peak can be seen. */
export const CLIP_HOLD_MS = 3000;

/**
 * Set level. It listens to about SET_LEVEL.seconds of singing, reading the raw peak every 100 ms,
 * and puts the loud parts (the 95th percentile of the peaks louder than `quietDb`) at `targetDb`.
 * -10 dBFS leaves about 10 dB of room above a strong reading, ProSoundWeb's figure
 * (https://www.prosoundweb.com/a-quick-easy-way-to-preset-console-input-gain/).
 */
export const SET_LEVEL = { seconds: 10, targetDb: -10, quietDb: -50, minReadings: 10 } as const;

/** The Input level Set level picks from raw peak readings, or null when too little was sung. */
export function setLevelInput(rawPeaksDb: readonly number[]): number | null {
	const loud = rawPeaksDb.filter((db) => Number.isFinite(db) && db > SET_LEVEL.quietDb).sort((a, b) => a - b);
	if (loud.length < SET_LEVEL.minReadings) return null;
	const top = loud[Math.min(loud.length - 1, Math.floor(loud.length * 0.95))];
	return Math.max(INPUT_DB.min, Math.min(INPUT_DB.max, Math.round(SET_LEVEL.targetDb - top)));
}

// ----------------------------------------------------------------------------------------------
// Feedback guard: cut the ringing note.

/**
 * Feedback guard cuts: a narrow dip at each ringing note, kept until the host clears them. An
 * automatic notch only touches the sound near the note that feeds back
 * (https://en.wikipedia.org/wiki/Feedback_suppressor). Depth, width and count are our own picks:
 * Q 20 is about a fourteenth of an octave wide.
 */
export const CUT = { gainDb: -12, q: 20, max: 6 } as const;
/** A new ringing note this close to a cut (in octaves) means that cut was not enough. */
export const SAME_NOTE_OCTAVES = 1 / 6;

/**
 * What the guard does about a ringing note at `hz`: add a cut, or (when the note is already cut,
 * or every cut is used) turn the mic down as before.
 */
export function cutFeedback(cuts: readonly number[], hz: number): { cuts: number[]; duck: boolean } {
	const same = cuts.some((cut) => Math.abs(Math.log2(hz / cut)) < SAME_NOTE_OCTAVES);
	if (same || cuts.length >= CUT.max || !(hz > 0)) return { cuts: [...cuts], duck: true };
	return { cuts: [...cuts, Math.round(hz)], duck: false };
}

/** The mic fader as a gain: 0 silent, 70 unity, 100 about +6 dB. */
export function volumeGain(volume: number): number {
	const v = Math.min(100, Math.max(0, volume));
	if (v <= 0) return 0;
	const db = v <= 70 ? -40 * (1 - v / 70) : (6 * (v - 70)) / 30;
	return 10 ** (db / 20);
}

/** Echo repeat times in seconds. */
export const ECHO_SECONDS: Record<EchoSpeed, number> = { quick: 0.12, medium: 0.25, slow: 0.4 };
