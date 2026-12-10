/**
 * Which devices play the song (Trevor, 2026-12-07: "should be able to decide what devices will
 * output audio (for example, host device, and associated screens)"; mockup
 * /mnt/project-files/sound-outputs/). Each Soundstage and each host screen is a sound output. The
 * host turns each one on or off on the Screens card, or under Song sound in Mics and speakers. A Soundstage plays the song unless turned off,
 * as before; a host screen plays it only when turned on, through the speaker its mics use.
 *
 * Every output that plays reports its own speaker delay, and the room lines them all up on the
 * slowest one (queue.ts largestStageDelay); an output that is off counts for nothing there and loads
 * no song audio.
 */

/**
 * How a sound output got into the room: a screen added by its code (`screen`), a Soundstage opened
 * from a host screen with the host key (`stage`), or a host screen itself (`host`).
 */
export type OutputKind = 'screen' | 'stage' | 'host';

/** One output as the host's Screens card lists it. `delay` is in seconds, while it plays. */
export interface OutputInfo {
	id: string;
	kind: OutputKind;
	name: string;
	online: boolean;
	sound: boolean;
	delay?: number;
}

/**
 * The id a host screen or a Soundstage opened with the host key gives itself: random, kept for its
 * browser tab (sessionStorage), so a reload keeps the host's choice. A screen added by its code is
 * known by its screen id instead (screens.ts ScreenInfo.id).
 */
export const OUTPUT_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** An output id from a message or an address, or null. */
export function readOutputId(value: unknown): string | null {
	return typeof value === 'string' && OUTPUT_ID.test(value) ? value : null;
}

/**
 * Whether an output plays the song when the host has not chosen: every Soundstage does, as it did
 * before there was a choice; a host screen does not, since most hosts play the song on a Soundstage.
 */
export function soundByDefault(kind: OutputKind): boolean {
	return kind !== 'host';
}

/** Whether an output plays the song: the host's choice, else the default for its kind. */
export function playsSound(kind: OutputKind, chosen: boolean | undefined): boolean {
	return chosen ?? soundByDefault(kind);
}

/** The host's choices for the outputs opened with the host key, by output id, as stored. */
export type SoundChoices = Record<string, boolean>;

/** The choices as stored, dropping anything that is not one. */
export function parseSoundChoices(value: unknown): SoundChoices {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
	const out: SoundChoices = {};
	for (const [id, on] of Object.entries(value)) if (readOutputId(id) && typeof on === 'boolean') out[id] = on;
	return out;
}

/** The choices with one changed. */
export function withSoundChoice(choices: SoundChoices, id: string, on: boolean): SoundChoices {
	return { ...choices, [id]: on };
}

/** What the card sends to turn one output on or off, or null when it is not that. */
export function parseSoundChange(body: unknown): { id: string; on: boolean } | null {
	if (!body || typeof body !== 'object') return null;
	const { id, on } = body as Record<string, unknown>;
	const output = readOutputId(id);
	return output && typeof on === 'boolean' ? { id: output, on } : null;
}

/**
 * The list for the Screens card: this host screen first (`own`, listed even before its socket is in
 * the room), then other host screens only while they play (so the host can turn them off), then the
 * screens added by their code in the order they were added, then the Soundstages opened with the
 * host key.
 */
export function outputRows(outputs: readonly OutputInfo[], own: string): OutputInfo[] {
	const here = outputs.find((o) => o.kind === 'host' && o.id === own) ?? { id: own, kind: 'host', name: '', online: true, sound: false };
	const hosts = outputs.filter((o) => o.kind === 'host' && o.id !== own && o.sound);
	return [here, ...hosts, ...outputs.filter((o) => o.kind === 'screen'), ...outputs.filter((o) => o.kind === 'stage')];
}

/** True when no device that is connected now plays the song, for the card's warning. */
export function noSound(rows: readonly OutputInfo[]): boolean {
	return !rows.some((row) => row.online && row.sound);
}

/** A delay as the card shows it: whole milliseconds. */
export function delayMs(seconds: number): number {
	return Math.round(seconds * 1000);
}
