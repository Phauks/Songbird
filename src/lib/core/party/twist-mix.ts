/**
 * What a twist (twists.ts) does to the room's mix when its song starts, and how the mix goes back
 * after it. Kept apart from twists.ts so the queue can use it without importing the room's rules.
 * Pure TypeScript.
 */
import type { MixSettings, QueueEntry } from '../room/queue.ts';
import type { TwistKind } from './settings.ts';

/** Semitones "Key up 2" adds, and the rates of "A bit faster" and "Slow ballad" (party modes design). */
export const TWIST_KEY = 2;
export const FASTER_RATE = 1.15;
export const BALLAD_RATE = 0.85;
/** Points a twisted song adds to the song-fair score when the host turns the bonus on (our own pick). */
export const TWIST_BONUS = 5;

/** A twist drawn for a queue entry. */
export interface Twist {
	kind: TwistKind;
	/** Server ms it was drawn. */
	at: number;
	/** Key up: the entry's own key change before the twist, so taking the twist off restores it. */
	keyFrom?: number | null;
	/** No guide vocals: the vocals fader before the song, set back when the next song starts. */
	vocals?: number;
}

/** The rate a speed twist plays at, or null. */
export function twistRate(entry: Pick<QueueEntry, 'twist'> | null | undefined): number | null {
	if (entry?.twist?.kind === 'faster') return FASTER_RATE;
	if (entry?.twist?.kind === 'ballad') return BALLAD_RATE;
	return null;
}

/**
 * The mix as a song starts: a speed twist sets the tempo and No guide vocals the vocals fader;
 * after a twisted song the tempo goes back to 1.00x and the fader to where it was. The song
 * starting keeps the fader's old level in its twist. Key up works through the entry's key
 * (QueueEntry.key), which the queue already sets and resets.
 */
export function twistMix(mix: MixSettings, next: QueueEntry, previous: QueueEntry | null): { mix: MixSettings; next: QueueEntry } {
	let out = mix;
	const rate = twistRate(next);
	if (rate !== null) out = { ...out, tempo: rate };
	else if (twistRate(previous) !== null) out = { ...out, tempo: 1 };
	if (previous?.twist?.kind === 'noGuide' && previous.twist.vocals !== undefined) out = { ...out, vocals: previous.twist.vocals };
	if (next.twist?.kind === 'noGuide') return { mix: { ...out, vocals: 0 }, next: { ...next, twist: { ...next.twist, vocals: out.vocals } } };
	return { mix: out, next };
}
