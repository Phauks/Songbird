/**
 * Stage look and lyric reading settings (approved mockups 2026-12-03,
 * https://claude.ai/artifact/TjC8yqq2WM7N2LccfyCUEK). Pure TypeScript: the stage and admin screens
 * draw from these rules, the room stores the settings in `DisplaySettings`.
 *
 * Trevor, 2026-12-03: "Visuals, yes! Even if there is a video, let there be a choice", and
 * "Accessibility relates to lyrics".
 */
import type { TimedLyrics } from '../ports.ts';

/**
 * What fills the stage behind everything else. `pictures` shows the host's own folder
 * (pictures.ts), `photos` the guest photos the host chose (photos.ts).
 */
export const LOOKS = ['glow', 'visualizer', 'shader', 'plain', 'pictures', 'photos'] as const;
export type Look = (typeof LOOKS)[number];

/** What a song's music video does when it has one: fill the stage, sit in a corner, or not show. */
export const VIDEO_MODES = ['full', 'corner', 'skip'] as const;
export type VideoMode = (typeof VIDEO_MODES)[number];

/** Visualizers drawn with Canvas 2D, so they work without a graphics chip. */
export const VISUALIZERS = ['pulse', 'bars', 'ribbon', 'starfield'] as const;
export type Visualizer = (typeof VISUALIZERS)[number];

/** Shader scenes, drawn with WebGL 2. Our own shaders, no third-party presets. */
export const SHADERS = ['aurora', 'nebula', 'liquid'] as const;
export type Shader = (typeof SHADERS)[number];

export const QUALITIES = ['auto', 'high', 'low'] as const;
export type Quality = (typeof QUALITIES)[number];

/** Lyric lines on screen (LookSettings.lines): a count from the current line, or the line before too. */
export const LYRIC_LINES = [1, 2, 3, 'previous'] as const;
export type LyricLines = (typeof LYRIC_LINES)[number];
export const LYRIC_POSITIONS = ['middle', 'lower', 'top'] as const;
export type LyricPosition = (typeof LYRIC_POSITIONS)[number];

export const COLOR_SCHEMES = ['songbird', 'colorblind', 'contrast', 'custom'] as const;
export type ColorScheme = (typeof COLOR_SCHEMES)[number];

export const BACKDROPS = ['none', 'soft', 'solid'] as const;
export type Backdrop = (typeof BACKDROPS)[number];

export const MOTIONS = ['system', 'reduce', 'full'] as const;
export type Motion = (typeof MOTIONS)[number];

export const ROMANIZATIONS = ['off', 'under', 'instead'] as const;

/** How long each picture of the pictures look stays up, in seconds. */
export const PICTURE_SECONDS = [8, 15, 30, 60] as const;
export type PictureSeconds = (typeof PICTURE_SECONDS)[number];
export type Romanization = (typeof ROMANIZATIONS)[number];

/** The stems the visuals can follow; guitar and piano count as "other" (parseEnvelopes). */
export const VISUAL_STEMS = ['bass', 'drums', 'vocals', 'other'] as const;
export type VisualStem = (typeof VISUAL_STEMS)[number];
export type StemSwitches = Record<VisualStem, boolean>;

/** The look and reading part of the room's display settings. */
export interface LookSettings {
	look: Look;
	videoMode: VideoMode;
	visualizer: Visualizer;
	shader: Shader;
	/** Which stems move the visuals. */
	reactTo: StemSwitches;
	/** How much the look is dimmed behind the lyrics, 0 to 100. */
	dim: number;
	quality: Quality;
	/** A different look for each song, in turn. */
	cycleLooks: boolean;
	pictureSeconds: PictureSeconds;
	/** Guests may send photos from their phones (the host still chooses each one). */
	guestPhotos: boolean;
	/** The stage shows who sent each guest photo, when they chose to give their name. */
	photoNames: boolean;
	/**
	 * Lines of lyrics on screen: the current one and the next ones, or 'previous' for the line
	 * just sung, the current one and the next one (Trevor, 2026-12-05: lyrics that run a little
	 * fast or slow can still be read).
	 */
	lines: LyricLines;
	position: LyricPosition;
	colors: ColorScheme;
	/** Custom colours for sung and not yet sung words, used when `colors` is "custom". */
	customSung: string;
	customUnsung: string;
	backdrop: Backdrop;
	motion: Motion;
	romanization: Romanization;
}

export const DEFAULT_LOOK: LookSettings = {
	look: 'glow',
	videoMode: 'full',
	visualizer: 'pulse',
	shader: 'aurora',
	reactTo: { bass: true, drums: true, vocals: true, other: false },
	dim: 55,
	quality: 'auto',
	cycleLooks: false,
	pictureSeconds: 15,
	guestPhotos: false,
	photoNames: true,
	lines: 'previous',
	position: 'middle',
	colors: 'songbird',
	customSung: '#49b6ff',
	customUnsung: '#f6f0ff',
	backdrop: 'soft',
	motion: 'system',
	romanization: 'under'
};

const HEX = /^#[0-9a-f]{6}$/i;

const CHOICES: { [K in keyof LookSettings]?: readonly unknown[] } = {
	look: LOOKS,
	videoMode: VIDEO_MODES,
	visualizer: VISUALIZERS,
	shader: SHADERS,
	quality: QUALITIES,
	pictureSeconds: PICTURE_SECONDS,
	lines: LYRIC_LINES,
	position: LYRIC_POSITIONS,
	colors: COLOR_SCHEMES,
	backdrop: BACKDROPS,
	motion: MOTIONS,
	romanization: ROMANIZATIONS
};

/**
 * Checks the look fields of a `display` message. Returns the checked fields (possibly none), or
 * null when any field is malformed, so the whole message is dropped.
 */
export function parseLookSettings(input: Record<string, unknown>): Partial<LookSettings> | null {
	const out: Record<string, unknown> = {};
	for (const [key, allowed] of Object.entries(CHOICES)) {
		if (!(key in input)) continue;
		if (!allowed!.includes(input[key])) return null;
		out[key] = input[key];
	}
	if ('reactTo' in input) {
		const value = input.reactTo;
		if (typeof value !== 'object' || value === null) return null;
		const switches: Partial<StemSwitches> = {};
		for (const [stem, on] of Object.entries(value)) {
			if (!VISUAL_STEMS.includes(stem as VisualStem) || typeof on !== 'boolean') return null;
			switches[stem as VisualStem] = on;
		}
		out.reactTo = switches;
	}
	if ('dim' in input) {
		const dim = input.dim;
		if (typeof dim !== 'number' || !Number.isInteger(dim) || dim < 0 || dim > 100) return null;
		out.dim = dim;
	}
	for (const key of ['cycleLooks', 'guestPhotos', 'photoNames'] as const)
		if (key in input) {
			if (typeof input[key] !== 'boolean') return null;
			out[key] = input[key];
		}
	for (const key of ['customSung', 'customUnsung'] as const)
		if (key in input) {
			if (typeof input[key] !== 'string' || !HEX.test(input[key] as string)) return null;
			out[key] = (input[key] as string).toLowerCase();
		}
	return out as Partial<LookSettings>;
}

/**
 * Merges a partial change into saved look settings. `reactTo` merges stem by stem, so turning
 * one stem off keeps the others.
 */
export function mergeLook<T extends LookSettings>(
	current: T,
	change: Partial<Omit<T, 'reactTo'>> & { reactTo?: Partial<StemSwitches> }
): T {
	return { ...current, ...change, reactTo: { ...current.reactTo, ...change.reactTo } };
}

/** Fills look fields an older room lacks, keeping any valid saved ones. */
export function upgradeLook(saved: unknown): LookSettings {
	const look: LookSettings = { ...DEFAULT_LOOK, reactTo: { ...DEFAULT_LOOK.reactTo } };
	if (typeof saved !== 'object' || saved === null) return look;
	const input = saved as Record<string, unknown>;
	// Field by field, so one bad saved value does not throw the others away.
	for (const key of Object.keys(DEFAULT_LOOK)) {
		if (!(key in input)) continue;
		const checked = parseLookSettings({ [key]: input[key] });
		if (checked) Object.assign(look, mergeLook(look, checked));
	}
	return look;
}

/** Reading presets from the Lyrics and reading card. Each sets many options at once. */
export const READING_PRESETS = {
	standard: {
		size: 'large',
		highlight: 'wipe',
		lines: 'previous',
		position: 'middle',
		colors: 'songbird',
		backdrop: 'soft',
		motion: 'system'
	},
	easy: {
		font: 'Atkinson Hyperlegible',
		size: 'giant',
		highlight: 'underline',
		lines: 2,
		position: 'middle',
		colors: 'contrast',
		backdrop: 'solid',
		motion: 'reduce',
		look: 'plain'
	},
	party: {
		size: 'large',
		highlight: 'wipe',
		lines: 'previous',
		position: 'lower',
		colors: 'songbird',
		backdrop: 'soft',
		motion: 'full',
		look: 'visualizer',
		cycleLooks: true
	},
	lowPower: { look: 'glow', quality: 'low', motion: 'system' }
} as const;
export type ReadingPreset = keyof typeof READING_PRESETS;

/**
 * Colours for lyrics and the notes lane. `sung` null means each singer's own colour (the normal
 * Songbird look). Colorblind-safe uses the Okabe and Ito palette (Wong, Nature Methods 2011:
 * blue #0072B2, sky blue #56B4E9, orange #E69F00, yellow #F0E442), and its lane tells the tune
 * from the singer by shape as well as colour.
 */
export interface Palette {
	sung: string | null;
	unsung: string;
	next: string;
	/** Notes of the tune in the lane, and the singer's own pitch. */
	laneTarget: string;
	laneVoice: string | null;
	/** The stage background behind the lyric area, when the scheme sets one. */
	ground: string | null;
	/** Singer colours to use instead of the usual ones, for duets and groups. */
	singers: readonly string[] | null;
}

export function palette(settings: Pick<LookSettings, 'colors' | 'customSung' | 'customUnsung'>): Palette {
	switch (settings.colors) {
		case 'colorblind':
			return {
				sung: null,
				unsung: '#ffffff',
				next: '#d9d9d9',
				laneTarget: '#56b4e9',
				laneVoice: '#e69f00',
				ground: null,
				singers: ['#56b4e9', '#e69f00', '#f0e442', '#cc79a7']
			};
		case 'contrast':
			return {
				sung: '#ffd400',
				unsung: '#ffffff',
				next: '#e6e6e6',
				laneTarget: '#ffffff',
				laneVoice: '#ffd400',
				ground: '#000000',
				singers: null
			};
		case 'custom':
			return {
				sung: settings.customSung,
				unsung: settings.customUnsung,
				next: settings.customUnsung,
				laneTarget: settings.customUnsung,
				laneVoice: settings.customSung,
				ground: null,
				singers: null
			};
		default:
			return {
				sung: null,
				unsung: '#f6f0ff',
				next: '#d9cff0',
				laneTarget: 'rgba(255, 255, 255, 0.85)',
				laneVoice: null,
				ground: null,
				singers: null
			};
	}
}

/** Whether to hold still: the host's choice, or the laptop's own "reduce motion" setting. */
export function reducedMotion(motion: Motion, systemPrefersReduced: boolean): boolean {
	return motion === 'reduce' || (motion === 'system' && systemPrefersReduced);
}

/** What the stage actually draws, after quality, motion and graphics support are weighed. */
export type Renderer = 'glow' | 'still' | 'visualizer' | 'shader' | 'plain' | 'slides';

/**
 * Quality tiers, best first. `auto` starts at the top and steps down when frames are slow
 * (QualityGovernor); `low` starts at "canvas", never running shaders.
 */
export const TIERS = ['shader', 'canvas', 'still'] as const;
export type Tier = (typeof TIERS)[number];

export function startTier(quality: Quality): Tier {
	return quality === 'low' ? 'canvas' : 'shader';
}

export function chooseRenderer(look: Look, tier: Tier, reduced: boolean, webgl2: boolean): Renderer {
	if (look === 'plain') return 'plain';
	// Pictures cost little and are not motion, so they stay at every tier and with reduce motion
	// (which only drops the fade between them).
	if (look === 'pictures' || look === 'photos') return 'slides';
	// Reduce motion holds the picture still, whatever the look.
	if (reduced || tier === 'still') return 'still';
	if (look === 'shader') return webgl2 && tier === 'shader' ? 'shader' : 'visualizer';
	return look;
}

/**
 * "Change the look every song": the n-th song tonight gets the n-th look of this rotation, so
 * the order is fixed and every look comes round.
 */
export const LOOK_ROTATION: readonly Pick<LookSettings, 'look' | 'visualizer' | 'shader'>[] = [
	{ look: 'glow', visualizer: 'pulse', shader: 'aurora' },
	...VISUALIZERS.map((visualizer) => ({ look: 'visualizer' as const, visualizer, shader: 'aurora' as const })),
	...SHADERS.map((shader) => ({ look: 'shader' as const, visualizer: 'pulse' as const, shader }))
];

export function lookForSong(settings: LookSettings, songNumber: number): Pick<LookSettings, 'look' | 'visualizer' | 'shader'> {
	// Plain dark and the host's own pictures are deliberate choices: they stay all night.
	if (!settings.cycleLooks || settings.look === 'plain' || settings.look === 'pictures' || settings.look === 'photos') return settings;
	const n = ((songNumber % LOOK_ROTATION.length) + LOOK_ROTATION.length) % LOOK_ROTATION.length;
	return LOOK_ROTATION[n];
}

/**
 * Watches frame times and steps the quality down when the laptop cannot keep up. Under `auto`,
 * frames averaging slower than `slowMs` over `windowMs` drop one tier (shader, then canvas, then
 * a still picture). It never climbs back during a song; `reset` starts again at the next song.
 * A browser can fall back to software WebGL with no error to catch, so measuring frames is the
 * only signal.
 */
export class QualityGovernor {
	tier: Tier;
	private frames: number[] = [];
	private sum = 0;
	private since = 0;

	constructor(
		private quality: Quality,
		private windowMs = 3000,
		private slowMs = 1000 / 40
	) {
		this.tier = startTier(quality);
	}

	reset(quality: Quality = this.quality): void {
		this.quality = quality;
		this.tier = startTier(quality);
		this.frames = [];
		this.sum = 0;
		this.since = 0;
	}

	/** Reports one frame's duration in ms; returns the tier to draw with. */
	frame(ms: number): Tier {
		if (this.quality === 'high' || this.tier === 'still') return this.tier;
		// A hidden window or a stall (over a second) says nothing about drawing speed.
		if (!(ms > 0 && ms < 1000)) return this.tier;
		this.frames.push(ms);
		this.sum += ms;
		this.since += ms;
		while (this.sum - this.frames[0] >= this.windowMs) this.sum -= this.frames.shift()!;
		if (this.since >= this.windowMs && this.sum / this.frames.length > this.slowMs) {
			this.tier = TIERS[TIERS.indexOf(this.tier) + 1];
			this.frames = [];
			this.sum = 0;
			this.since = 0;
		}
		return this.tier;
	}
}

/**
 * Keeps visual brightness from flashing. WCAG 2.3.1 allows at most three flashes in any one
 * second, a flash being a pair of opposing brightness changes of 10% or more
 * (https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html). This
 * guard lets a value rise or fall freely, but once it has turned around `maxTurns` times within
 * a second it holds steady until the oldest turn leaves that second. Our own design.
 */
export class FlashGuard {
	private value = 0;
	private direction = 0;
	/** Where the current rise or fall started, to measure its size. */
	private from = 0;
	private turns: number[] = [];

	constructor(
		private maxTurns = 5,
		private threshold = 0.1
	) {}

	/** Takes the wanted brightness (0 to 1) at time `t` seconds and returns the safe one. */
	next(wanted: number, t: number): number {
		this.turns = this.turns.filter((at) => t - at < 1);
		const change = wanted - this.value;
		const direction = Math.sign(change);
		if (direction !== 0 && direction !== this.direction && Math.abs(this.value - this.from) >= this.threshold) {
			// A big swing is turning round: one more half of a flash.
			if (this.turns.length >= this.maxTurns) return this.value;
			this.turns.push(t);
		}
		if (direction !== 0 && direction !== this.direction) {
			this.direction = direction;
			this.from = this.value;
		}
		this.value = wanted;
		return wanted;
	}
}

/**
 * Calm reactions (Trevor, 2026-12-04: visuals "shouldn't compete" with the lyrics, and beat-synced
 * flashing "was really bad, especially when people are staring at a screen"). The stage's overall
 * brightness stays almost still, and the music moves shape, size, speed and colour only slowly.
 * The numbers are our own choices: brightness moves at most 8% a second, so it can never make a
 * WCAG flash (an up-and-down swing of 10% or more) within one second, and stem levels follow the
 * music over about a second rather than on each beat.
 */
export const CALM = {
	/** The stage's brightness, 0 to 1: the base and how much the music can add on top. */
	brightnessBase: 0.82,
	brightnessRange: 0.1,
	/** Fastest brightness change, per second. */
	brightnessPerSecond: 0.08,
	/** Seconds a stem level takes to rise, or fall, most of the way to the music's level. */
	riseSeconds: 0.8,
	fallSeconds: 1.6,
	/** Fastest change of a stem level, per second. */
	levelPerSecond: 0.6
} as const;

/** A value that follows a target smoothly and never changes faster than `perSecond`. */
export class SlowValue {
	constructor(
		public value: number,
		private perSecond: number,
		private riseSeconds = 0,
		private fallSeconds = riseSeconds
	) {}

	/** Moves towards `target` over `dt` seconds and returns the new value. */
	next(target: number, dt: number): number {
		if (!(dt > 0)) return this.value;
		const seconds = target > this.value ? this.riseSeconds : this.fallSeconds;
		// Easing: cover about 63% of the gap per `seconds`; then cap the speed.
		const eased = seconds > 0 ? this.value + (target - this.value) * (1 - Math.exp(-dt / seconds)) : target;
		const limit = this.perSecond * dt;
		this.value += Math.max(-limit, Math.min(limit, eased - this.value));
		return this.value;
	}
}

/** Turns raw stem levels into calm ones, and gives the stage's steady brightness. */
export class CalmReaction {
	private stems = Object.fromEntries(
		[...VISUAL_STEMS, 'energy'].map((stem) => [stem, new SlowValue(0, CALM.levelPerSecond, CALM.riseSeconds, CALM.fallSeconds)])
	) as Record<VisualStem | 'energy', SlowValue>;
	private light = new SlowValue(CALM.brightnessBase, CALM.brightnessPerSecond, 2, 2);

	/** Takes this frame's raw levels and the seconds since the last frame. */
	next(raw: StemLevels, dt: number): { levels: StemLevels; brightness: number } {
		const levels = { ...raw };
		for (const stem of [...VISUAL_STEMS, 'energy'] as const) levels[stem] = this.stems[stem].next(raw[stem], dt);
		const brightness = this.light.next(CALM.brightnessBase + CALM.brightnessRange * levels.energy, dt);
		return { levels, brightness };
	}
}

/**
 * Per-stem loudness measured once when a song is prepared (`songbird-processor envelopes`), so
 * visuals stay in step with the song and cost almost nothing to draw. Values 0 to 255.
 */
export interface StemEnvelopes {
	version: 1;
	/** Values per second. */
	fps: number;
	stems: Partial<Record<VisualStem, number[]>>;
}

/**
 * Stems the visuals count as one of their four: HT-Demucs 6-stem splits guitar and piano out of
 * "other", and the karaoke model splits backing vocals from the lead (processor/engine.toml), while
 * the look's switches still name four stems.
 */
const FOLDED: Readonly<Record<string, VisualStem>> = { guitar: 'other', piano: 'other', backing: 'vocals' };

/** Frame by frame, the louder of two envelopes; the longer one's tail is kept. */
function louder(a: number[], b: number[]): number[] {
	return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => Math.max(a[i] ?? 0, b[i] ?? 0));
}

/**
 * envelopes.json as the rented GPU writes it: every stem by its own name (vocals, backing, drums,
 * bass, guitar, piano, other), so the mixer can show each fader its own part. Values 0 to 255.
 */
export interface RawEnvelopes {
	version: 1;
	fps: number;
	stems: Record<string, number[]>;
	/**
	 * Each stem's loud level in dB, which its values are relative to (processor/src/envelope.rs).
	 * Files made before it was measured have none.
	 */
	loud?: Record<string, number>;
}

export function parseRawEnvelopes(value: unknown): RawEnvelopes | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	if (input.version !== 1 || typeof input.fps !== 'number' || !(input.fps > 0 && input.fps <= 200)) return null;
	if (typeof input.stems !== 'object' || input.stems === null) return null;
	const stems: Record<string, number[]> = {};
	for (const [name, values] of Object.entries(input.stems)) {
		if (!/^[a-z0-9_-]{1,40}$/.test(name)) continue;
		if (!Array.isArray(values) || !values.every((v) => typeof v === 'number' && v >= 0 && v <= 255)) return null;
		stems[name] = values;
	}
	const loud: Record<string, number> = {};
	if (typeof input.loud === 'object' && input.loud !== null) {
		for (const [name, db] of Object.entries(input.loud)) {
			if (Object.hasOwn(stems, name) && typeof db === 'number' && db >= -200 && db <= 50) loud[name] = db;
		}
	}
	return Object.keys(loud).length ? { version: 1, fps: input.fps, stems, loud } : { version: 1, fps: input.fps, stems };
}

/** The four stems the visuals follow, from envelopes.json or from already folded envelopes. */
export function parseEnvelopes(value: unknown): StemEnvelopes | null {
	const raw = parseRawEnvelopes(value);
	if (!raw) return null;
	const stems: StemEnvelopes['stems'] = {};
	for (const [name, values] of Object.entries(raw.stems)) {
		const stem = (Object.hasOwn(FOLDED, name) ? FOLDED[name] : name) as VisualStem;
		if (!VISUAL_STEMS.includes(stem)) continue;
		const had = stems[stem];
		stems[stem] = had ? louder(had, values) : values;
	}
	return { version: 1, fps: raw.fps, stems };
}

export type StemLevels = Record<VisualStem, number> & { energy: number };

/** Each stem's level (0 to 1) at song time `t`, read between frames. Switched-off stems read 0. */
export function levelsAt(envelopes: StemEnvelopes | null, t: number, reactTo: StemSwitches): StemLevels {
	const levels = { bass: 0, drums: 0, vocals: 0, other: 0, energy: 0 };
	if (!envelopes) return levels;
	const position = t * envelopes.fps;
	let on = 0;
	for (const stem of VISUAL_STEMS) {
		const values = envelopes.stems[stem];
		if (!reactTo[stem] || !values?.length) continue;
		on++;
		const i = Math.floor(position);
		if (i < 0 || i >= values.length) continue;
		const a = values[i];
		const b = values[Math.min(i + 1, values.length - 1)];
		levels[stem] = (a + (b - a) * (position - i)) / 255;
		levels.energy += levels[stem];
	}
	levels.energy = on ? levels.energy / on : 0;
	return levels;
}

/** One line of lyrics as the stage draws it, with how far each word has been sung (0 to 1). */
export interface ShownLine {
	index: number;
	words: { text: string; progress: number; roman?: string }[];
	current: boolean;
	roman?: string;
	/** Sung over the line before it by another singer: drawn beside it, both lit at once. */
	together?: boolean;
	/** While the break line shows, the line about to be sung and those after it:
	 * they wait small below the cue, which takes the middle place. */
	next?: boolean;
}

/**
 * Romanized lyrics, kept beside `lyrics.json` as `roman.json` (agreed with the lyrics work,
 * 2026-12-03): one entry per line, with the line's text to check it still matches, and either a
 * romanized word for each word or one string for the whole line.
 */
export interface RomanLine {
	line: string;
	words?: string[];
	text?: string;
}

/** Reads `roman.json` as the processor writes it (processor/src/roman.rs), or [] when it is not usable. */
export function parseRoman(value: unknown): (RomanLine | null)[] {
	if (typeof value !== 'object' || value === null) return [];
	const input = value as Record<string, unknown>;
	if (input.version !== 1 || !Array.isArray(input.lines)) return [];
	return input.lines.map((entry): RomanLine | null => {
		if (typeof entry !== 'object' || entry === null) return null;
		const { line, words, text } = entry as Record<string, unknown>;
		if (typeof line !== 'string') return null;
		if (Array.isArray(words) && words.every((w) => typeof w === 'string')) return { line, words };
		if (typeof text === 'string') return { line, text };
		return null;
	});
}

/**
 * The lines on screen at song time `t`: the line being sung (or the next one coming) and the
 * `count - 1` lines after it, or with 'previous' the line before it and the one after it. With `stepWords` (reduce motion) a word lights up whole when it
 * starts instead of wiping across. Lines sung at the same time by two singers (`together`) count
 * as one: all of them are current until the last one ends (approved mockup "Two singers at once",
 * 2026-12-06). With `waiting` (a cue shows) no line is current: the lines from the one about to
 * be sung on are marked `next` and one fewer of them shows, as the cue takes the current place.
 *
 * A line that is done stays current until the next line starts (Trevor, 2026-12-07: "once a line
 * of lyrics is done, we shouldn't move on until the next lyrics start"). With `hold` off, in an
 * intro or a break that shows its timer, the line about to be sung is current as soon as the one
 * before it ends, so it does not move back once the timer goes.
 */
export function lyricWindow(
	lyrics: TimedLyrics | null,
	t: number,
	count: LyricLines,
	stepWords = false,
	roman: readonly (RomanLine | null)[] = [],
	waiting = false,
	hold = true
): ShownLine[] {
	if (!lyrics?.lines.length) return [];
	const lines = lyrics.lines;
	const lineEnd = (i: number) => lines[i].words.at(-1)?.end ?? 0;
	// The first line not yet finished; past the last one, the last line stays up.
	let current = lines.findIndex((_, i) => lineEnd(i) > t);
	if (current === -1) current = lines.length - 1;
	// Held: the last line that has started, so a line just sung stays current through a short gap.
	if (hold && !waiting) current = Math.max(0, lines.findLastIndex((line) => (line.words[0]?.start ?? Infinity) <= t));
	// The group of lines sung together that the current line belongs to.
	let from = current;
	while (from > 0 && lines[from].together) from--;
	let to = current;
	while (lines[to + 1]?.together) to++;
	// While a cue shows (approved mockup "I · Cue in the middle", 2026-12-06), the cue takes the
	// current line's place: the line just sung stays above and the lines to come wait below, so
	// the window holds the same number of rows.
	const shown: ShownLine[] = [];
	const first = count === 'previous' ? Math.max(0, from - 1) : from;
	const last = count === 'previous' ? to + (waiting ? 0 : 1) : to + count - (waiting ? 2 : 1);
	for (let i = first; i < Math.min(lines.length, last + 1); i++) {
		const text = lines[i].words.map((w) => w.text).join(' ');
		const r = roman[i] && roman[i]!.line === text ? roman[i]! : null;
		const fitWords = r?.words && r.words.length === lines[i].words.length ? r.words : null;
		shown.push({
			index: i,
			current: !waiting && i >= from && i <= to,
			...(lines[i].together && i > first ? { together: true } : {}),
			...(waiting && i >= from ? { next: true } : {}),
			words: lines[i].words.map((word, w) => ({
				text: word.text,
				progress: wordProgress(word.start, word.end, t, stepWords),
				...(fitWords ? { roman: fitWords[w] } : {})
			})),
			...(r && !fitWords ? { roman: r.text ?? r.words?.join(' ') } : {})
		});
	}
	return shown;
}

export function wordProgress(start: number, end: number, t: number, step: boolean): number {
	if (t < start) return 0;
	if (step || t >= end || end <= start) return 1;
	return (t - start) / (end - start);
}

/** Text sizes for the lyric line being sung, in stage pixels (the stage is 1600 by 900). */
export const LYRIC_SIZES = { medium: 46, large: 58, huge: 76, giant: 96 } as const;

/** A letter's width as a share of the font size: our own estimate for the three stage fonts, in bold. */
const LETTER = 0.55;
/** A full-width character (Chinese, Japanese, Korean) is about as wide as the font size. */
const WIDE = /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7af\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
/** The smallest size a long line is shrunk to. */
const SMALLEST = 28;

/** A piece of a line that stays on one row: its width in letters, and whether a space comes before it. */
interface Piece {
	width: number;
	space: boolean;
}

/** A line's words as pieces. A word breaks only at its ends; full-width characters break anywhere. */
function pieces(words: readonly string[]): Piece[] {
	const out: Piece[] = [];
	for (const word of words) {
		let space = out.length > 0;
		let run = 0;
		for (const char of word) {
			if (WIDE.test(char)) {
				if (run) out.push({ width: run, space });
				out.push({ width: 1 / LETTER, space: run ? false : space });
				space = false;
				run = 0;
			} else run++;
		}
		if (run) out.push({ width: run, space });
	}
	return out;
}

/** The rows a line takes at `size` in a box `width` stage pixels wide, filling each row word by word as a browser does. */
export function rowsAt(words: readonly string[], size: number, width = 1020): number {
	const perRow = width / (size * LETTER);
	let rows = 1;
	let used = 0;
	for (const piece of pieces(words)) {
		const need = used + (used && piece.space ? 1 : 0) + piece.width;
		if (used && need > perRow) {
			rows++;
			used = piece.width;
		} else used = need;
	}
	return rows;
}

/**
 * Shrinks a long line so it fits in `rows` rows of a box `width` stage pixels wide, never under
 * 28 px. It counts the rows word by word (rowsAt): going by the letters alone, a line near the
 * limit took one row more than planned, as a word that does not fit moves to the next row whole.
 */
export function fitSize(px: number, words: readonly string[], width = 1020, rows = 2): number {
	let size = px;
	while (size > SMALLEST && rowsAt(words, size, width) > rows) size--;
	return size;
}

/** How big a line sung together with another is drawn, as a share of a line sung alone. */
const TOGETHER_SCALE = 0.8;
/** How big the lines before and after the current one are drawn, as a share of the current line. */
export const NEAR_SCALE = 0.6;
/** The width the lines have on a wide stage, in stage pixels; an upright stage is narrower (lyricTextWidth). */
export const LYRIC_WIDTH = 1020;
/** The width left for the words in a lyrics place `place` stage pixels wide: the box's side padding comes off (LyricsView.svelte `.lyrics`). */
export const lyricTextWidth = (place: number) => (place > 0 ? Math.max(240, place - 56) : LYRIC_WIDTH);
/** The box a line is fitted to, in stage pixels: narrower for one of two lines side by side. */
const lineWidth = (together: number, sides: boolean, width: number) => (sides && together > 1 ? width * 0.55 : width);

/**
 * A line's text size in stage pixels, for a line sung with `together - 1` others. It is the same
 * whether the line is the current one or not: the lines around the current one are the same
 * layout drawn smaller (lyricLineScale), so a line's words stay on the same rows before, while
 * and after it is sung (Trevor, 2026-12-09: the current line growing made long lines wrap; "no
 * reflow between active and inactive"). Before, a waiting line was fitted to one row at 0.6 of
 * the size and fitted again to two rows when it became current.
 */
export function lyricLineSize(px: number, words: readonly string[], together: number, sides: boolean, width = LYRIC_WIDTH): number {
	return fitSize(Math.round(px * (together > 1 ? TOGETHER_SCALE : 1)), words, lineWidth(together, sides, width), together > 1 ? 1 : 2);
}

/** How much smaller a row is drawn than its layout: 1 for the current row, `NEAR_SCALE` of a lone current line for the others. */
export function lyricLineScale(current: boolean, together: number): number {
	return current ? 1 : together > 1 ? NEAR_SCALE / TOGETHER_SCALE : NEAR_SCALE;
}

/** Line height of the lyrics on the stage (LyricsView.svelte `.sized`). */
const LYRIC_LINE_HEIGHT = 1.12;

/**
 * The height, in stage pixels, of the lyrics box for a whole song, so it never grows or shrinks to
 * fit a line (Trevor, 2026-12-06: "it should be a fixed (well, not changing during song) height").
 * The tallest window the song can show: the current line (up to two rows, smaller when sung
 * together), the lines around it as the same rows at 0.6 of the size, or the cue in the current
 * line's place. Sizes follow LyricsView.svelte; `width` is the measured width for the words, and
 * letter sizes are our own estimates (fitSize).
 */
export function lyricsBoxHeight(
	lines: TimedLyrics['lines'],
	o: { px: number; count: LyricLines; roman: boolean; sides: boolean; heads: boolean; width?: number }
): number {
	const width = o.width ?? LYRIC_WIDTH;
	const GAP = 16;
	const INNER = 12;
	const PAD = 48;
	const groups: number[][] = [];
	lines.forEach((line, i) => {
		if (line.together && groups.length) groups[groups.length - 1].push(i);
		else groups.push([i]);
	});
	if (!groups.length) return 0;
	const lineHeight = (i: number, k: number) => {
		const words = lines[i].words.map((word) => word.text);
		const size = lyricLineSize(o.px, words, k, o.sides, width);
		// fitSize stops shrinking at 28 px, so a very long line can still take more rows.
		return rowsAt(words, size, lineWidth(k, o.sides, width)) * size * LYRIC_LINE_HEIGHT + (o.roman ? 4 + size * 0.5 * LYRIC_LINE_HEIGHT : 0);
	};
	/** Each group's height as the current row; around the current row it is drawn smaller. */
	const laidOut = groups.map((group) => group.reduce((h, i) => h + lineHeight(i, group.length), 0) + INNER * (group.length - 1));
	const groupHeight = (g: number, current: boolean) => (groups[g] ? laidOut[g] * lyricLineScale(current, groups[g].length) : null);
	/** The cue sits in a place one current row high (LyricsView.svelte `.cue-slot`). */
	const cue = o.px * LYRIC_LINE_HEIGHT;
	const stack = (rows: (number | null)[]) => {
		const shown = rows.filter((h): h is number => h !== null);
		return shown.reduce((a, b) => a + b, 0) + GAP * (shown.length - 1);
	};
	let tallest = 0;
	for (let g = 0; g < groups.length; g++) {
		const after = (n: number) => Array.from({ length: n }, (_, j) => groupHeight(g + 1 + j, false));
		const upcoming = (n: number) => Array.from({ length: n }, (_, j) => groupHeight(g + j, false));
		const singing =
			o.count === 'previous'
				? stack([groupHeight(g - 1, false), groupHeight(g, true), groupHeight(g + 1, false)])
				: stack([groupHeight(g, true), ...after(o.count - 1)]);
		const waiting = o.count === 'previous' ? stack([groupHeight(g - 1, false), cue, groupHeight(g, false)]) : stack([cue, ...upcoming(o.count - 1)]);
		tallest = Math.max(tallest, singing, waiting);
	}
	return Math.ceil(PAD + (o.heads ? 22 * LYRIC_LINE_HEIGHT + GAP : 0) + tallest);
}

/**
 * The text size for a song, in stage pixels: the chosen size, or the largest one under it whose
 * box (lyricsBoxHeight) fits in `room` stage pixels of height. A song whose long lines stack up
 * (each line around the current one keeps its rows) would otherwise run out of its box with the
 * notes lane on. One size for the whole song, so nothing changes size while it plays.
 */
export function lyricSizeFor(lines: TimedLyrics['lines'], o: Parameters<typeof lyricsBoxHeight>[1], room: number): number {
	let px = o.px;
	if (!(room > 0)) return px;
	while (px > SMALLEST && lyricsBoxHeight(lines, { ...o, px }) > room) px -= 2;
	return px;
}

/**
 * Where a song's music video goes: filling the stage, in a corner window with the look behind,
 * or nowhere. Only when the room shows videos and this song has one (Trevor, 2026-12-03:
 * "Even if there is a video, let there be a choice").
 */
export function videoLayout(settings: { video: boolean; videoMode: VideoMode }, hasVideo: boolean): 'full' | 'corner' | 'none' {
	if (!settings.video || !hasVideo || settings.videoMode === 'skip') return 'none';
	return settings.videoMode;
}

/**
 * Whether song time `t` is in a long gap between sung lines, so the look can come forward.
 * True when the last word ended at least a second ago and the next starts `minGap` or more away.
 */
export function inLongBreak(lyrics: TimedLyrics | null, t: number, minGap = 6): boolean {
	if (!lyrics?.lines.length) return false;
	let lastEnd = -Infinity;
	let nextStart = Infinity;
	for (const line of lyrics.lines)
		for (const word of line.words) {
			if (word.start <= t) lastEnd = Math.max(lastEnd, word.end);
			else nextStart = Math.min(nextStart, word.start);
		}
	return t - lastEnd >= 1 && nextStart - t >= minGap - 1 && nextStart - lastEnd >= minGap;
}
