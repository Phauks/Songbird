/**
 * Pause and play, timed at the tap (thread "Fix slow, choppy playback on phone", 2026-12-11).
 *
 * The device that taps pause or play acts at once, before the room answers, and the room times
 * the change at the moment of the tap (`at`, on the room's clock) rather than when the message
 * arrives. Both then hold the same song point, so the tapping device does not jump when the room's
 * answer comes. Without `at` the room's answer is half a round trip later than the tap: after a
 * resume that device would play ahead of the room by that much. Our own reasoning; the round trip
 * from a phone to the relay is often 50 to 150 ms.
 */
import type { Playback } from '#lib/core/room/queue.ts';

/**
 * How far back a tap's time is believed, in ms. A message that took longer (a phone that was
 * offline) is timed when it arrives. Our own choice: a little over the slowest round trips seen.
 */
export const TAP_WINDOW_MS = 1000;

/** The room-clock time to apply a tap sent at `at`: between TAP_WINDOW_MS ago and now; now when unknown. */
export function tapTime(at: number | undefined, now: number): number {
	if (at === undefined || !Number.isFinite(at)) return now;
	return Math.min(now, Math.max(now - TAP_WINDOW_MS, at));
}

/** The playback paused at room time `at`; null when nothing is playing. */
export function pausePlayback(playback: Playback | null, at: number): Playback | null {
	if (!playback || playback.pausedAt !== null) return null;
	return { ...playback, pausedAt: at };
}

/**
 * The playback carried on at room time `at` from where it was paused (the start moves forward by
 * the pause); null when it is not paused.
 */
export function resumePlayback(playback: Playback | null, at: number): Playback | null {
	if (!playback || playback.pausedAt === null) return null;
	const from = Math.max(at, playback.pausedAt);
	return { ...playback, startedAt: playback.startedAt + (from - playback.pausedAt), pausedAt: null };
}

/** How long a tapping device waits for the room to show its tap before it takes the room's word, in ms (our own choice). */
export const TAP_ANSWER_MS = 3000;

/**
 * Whether the room's state shows a tap that paused (`paused`) or played: true once it does, or
 * once nothing is playing. Until then the tapping device keeps its own playback, so a state the
 * room sent before it read the tap does not start or stop the song again for a moment.
 */
export function tapShown(playback: Playback | null, paused: boolean): boolean {
	return !playback || (playback.pausedAt !== null) === paused;
}
