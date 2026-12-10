/**
 * Lower music for speech (talk-over ducking) and Speaker tone, from the approved "New sound
 * controls" mockup (Trevor, 2026-12-05, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro#page-soundcontrols).
 * Research: https://claude.ai/artifact/485rFYAS3TauaJ9k9sKkb4 (talk-over is like a DJ mixer's
 * talk-over button). Both can be switched off or left flat (Trevor, 2026-12-03).
 *
 * The mics play on the host screen and the song on the Soundstage, which can be different devices.
 * So the host screen listens to the chosen mic and tells the room when someone talks
 * (`{ type: 'talk' }`), and the Soundstage turns the song down. The dip arrives a little late,
 * which is fine for announcements (own analysis in the research report).
 */
import type { Mic } from '../room/queue.ts';

export const DUCK_DEPTHS = ['little', 'half', 'lot'] as const;
export type DuckDepth = (typeof DUCK_DEPTHS)[number];

/**
 * How far the song goes down for each Music level choice, in dB. Our own picks: about 10 dB sounds
 * half as loud (the usual rule of thumb for loudness, e.g. https://www.sengpielaudio.com/calculator-levelchange.htm),
 * so "Half" is -10 dB, with -6 dB and -20 dB either side.
 */
export const DUCK_DB: Record<DuckDepth, number> = { little: -6, half: -10, lot: -20 };

export interface DuckSettings {
	on: boolean;
	/** The mic to listen to, or null for the first wired mic. */
	mic: string | null;
	depth: DuckDepth;
}

export const DEFAULT_DUCK: DuckSettings = { on: false, mic: null, depth: 'half' };

/** Checks a change to the duck settings. Null when it holds a bad value or nothing. */
export function parseDuck(value: unknown): Partial<DuckSettings> | null {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<DuckSettings> = {};
	if ('on' in input) {
		if (typeof input.on !== 'boolean') return null;
		out.on = input.on;
	}
	if ('mic' in input) {
		const mic = input.mic;
		if (mic !== null && (typeof mic !== 'string' || mic.length === 0 || mic.length > 64)) return null;
		out.mic = mic as string | null;
	}
	if ('depth' in input) {
		if (!DUCK_DEPTHS.includes(input.depth as DuckDepth)) return null;
		out.depth = input.depth as DuckDepth;
	}
	return Object.keys(out).length ? out : null;
}

/** The wired mic Lower music for speech listens to: the chosen one, else the first. */
export function duckMic(settings: DuckSettings, mics: readonly Mic[]): Mic | null {
	const wired = mics.filter((mic) => mic.kind === 'wired');
	return wired.find((mic) => mic.id === settings.mic) ?? wired[0] ?? null;
}

/**
 * Talk detection on the host screen. Speech opens it above `openDb` (the mic's loudness after
 * Input level); it stays open `holdMs` after the last loud reading, so gaps between words keep the
 * music down. While open the host repeats the message every `refreshMs`, and the Soundstage lets the
 * music back up after `staleMs` without one, so a host screen that closes never leaves it down.
 * Our own numbers for speech near a mic set by Set level (peaks near -10 dBFS).
 */
export const TALK = { openDb: -38, holdMs: 1200, refreshMs: 1000, staleMs: 2500 } as const;

export interface TalkState {
	talking: boolean;
	/** When the last loud reading came, in ms. */
	lastLoud: number;
	/** When the host last told the room, in ms. */
	lastSent: number;
}

export const QUIET_TALK: TalkState = { talking: false, lastLoud: -Infinity, lastSent: -Infinity };

/**
 * One reading of the chosen mic. `send` is what to tell the room now (true: talking, false:
 * stopped), or null for nothing. `allowed` is false while the setting is off or the mic has a singer
 * on it, so singing never turns the song down.
 */
export function talkStep(state: TalkState, levelDb: number, now: number, allowed = true): { state: TalkState; send: boolean | null } {
	const loud = allowed && Number.isFinite(levelDb) && levelDb >= TALK.openDb;
	const lastLoud = loud ? now : state.lastLoud;
	const talking = allowed && now - lastLoud < TALK.holdMs;
	if (talking && (!state.talking || now - state.lastSent >= TALK.refreshMs)) return { state: { talking, lastLoud, lastSent: now }, send: true };
	if (!talking && state.talking) return { state: { talking, lastLoud, lastSent: now }, send: false };
	return { state: { ...state, talking, lastLoud }, send: null };
}

/** On the Soundstage: the song's gain for talk-over now (1 = unchanged). */
export function duckGain(settings: DuckSettings, talkUntil: number, now: number): number {
	return settings.on && now < talkUntil ? 10 ** (DUCK_DB[settings.depth] / 20) : 1;
}

// ----------------------------------------------------------------------------------------------
// Speaker tone

/**
 * Speaker tone goes this far each way, in dB; 0 changes nothing. 12 since 2026-12-10 (Trevor picked
 * "Settings, stronger"): at 6 the change was hard to hear. The song's limiter (stem-player.ts) and
 * the mics' Safety limiter come after the shelves, so a full boost cannot clip.
 */
export const SPEAKER_TONE_DB = 12;
/**
 * Where it acts: a low shelf lifts or cuts what is under `bass`, a high shelf what is over `treble`
 * (https://developer.mozilla.org/en-US/docs/Web/API/BiquadFilterNode/type). 250 Hz and 4 kHz since
 * 2026-12-10, from 100 Hz and 8 kHz. Our own reasoning, not a measured figure: small speakers play
 * little under about 100 Hz, so a shelf there changed what they could not play, and most of what
 * is heard as brightness lies under 8 kHz.
 */
export const SPEAKER_TONE_HZ = { bass: 250, treble: 4000 } as const;

export interface SpeakerTone {
	bass: number;
	treble: number;
}

export const FLAT_TONE: SpeakerTone = { bass: 0, treble: 0 };

/** Checks a change to Speaker tone. Null when it holds a bad value or nothing. */
export function parseSpeakerTone(value: unknown): Partial<SpeakerTone> | null {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<SpeakerTone> = {};
	for (const key of ['bass', 'treble'] as const)
		if (key in input) {
			const v = input[key];
			if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > SPEAKER_TONE_DB) return null;
			out[key] = Math.round(v);
		}
	return Object.keys(out).length ? out : null;
}
