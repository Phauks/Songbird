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
}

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
	presence: false
};

export interface MicMonitorSettings {
	/** "Play mics through speakers". Off until the host accepts the first-time tip. */
	on: boolean;
	/** The first-time tip was shown and accepted. */
	tipSeen: boolean;
	/** Output device name; null plays from the same place as the music. */
	output: string | null;
	howlGuard: boolean;
	/**
	 * The one host screen that plays the mics: the device id of the screen that last turned them on.
	 * Other host screens (a second laptop, a phone) never open their own mics, so two screens never
	 * play at once.
	 */
	player: string | null;
	/** Effects per mic id; a mic without an entry uses DEFAULT_MIC_FX. */
	fx: Record<string, MicFx>;
}

export const DEFAULT_MIC_MONITOR: MicMonitorSettings = { on: false, tipSeen: false, output: null, howlGuard: true, player: null, fx: {} };

/** A change to the mic settings from the admin: per-mic effect changes are partial. */
export type MicMonitorChange = Partial<Omit<MicMonitorSettings, 'fx'>> & { fx?: Record<string, Partial<MicFx>> };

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
	const { fx: fxChange, ...rest } = change;
	const fx = { ...settings.fx };
	for (const [id, partial] of Object.entries(fxChange ?? {})) fx[id] = { ...fxFor(settings, id), ...partial };
	const ids = Object.keys(fx);
	// Keep the newest entries if something sends too many.
	for (const id of ids.slice(0, Math.max(0, ids.length - MAX_MIC_FX))) delete fx[id];
	return { ...settings, ...rest, fx };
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
	for (const key of ['lowCut', 'presence'] as const)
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
	for (const key of ['on', 'tipSeen', 'howlGuard'] as const)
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
	let settings: MicMonitorSettings = { ...DEFAULT_MIC_MONITOR, fx: {} };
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
	labels: Readonly<Record<string, string>> = {}
): MonitorPlan {
	const wired = mics.filter((mic) => mic.kind === 'wired');
	return {
		enabled: settings.on && wired.length > 0,
		output: settings.output,
		howlGuard: settings.howlGuard,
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
	mics: { id: string; input: string | null; levelDb: number; howls: number }[];
}

/** The mic ids whose howl count went up between two status reads. */
export function newHowls(before: MonitorStatus | null, after: MonitorStatus): string[] {
	return after.mics
		.filter((mic) => mic.howls > (before?.mics.find((old) => old.id === mic.id)?.howls ?? 0))
		.map((mic) => mic.id);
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
