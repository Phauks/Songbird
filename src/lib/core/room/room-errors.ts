/**
 * Why the room turned a message down. Rules send the reason, never words; each screen words it
 * in its own language (`roomErrorWords` in src/lib/client/words.ts, docs/languages.md).
 */
export const ROOM_ERRORS = [
	'not-understood',
	'not-allowed',
	'name-first',
	'queue-full',
	'not-in-queue',
	'own-songs-only',
	'nothing-playing',
	'nothing-paused',
	'needs-singer',
	'not-singing',
	'own-part-only',
	'no-such-mic',
	'not-your-mic',
	'no-device-id',
	'phone-mics-off',
	'enough-phone-mics',
	'song-started',
	'already-ending',
	'host-skips-only',
	'singers-skip-only',
	'resume-first',
	'intro-skips-off',
	'break-skips-off',
	'not-ready-to-skip',
	'nothing-to-skip',
	'nothing-sung',
	'night-gone',
	'delay-timeout',
	'delay-heard',
	'host-key',
	'unknown-screen',
	'votes-off',
	'voting-closed',
	'own-song',
	'pick-a-singer',
	'battles-off',
	'challenges-off',
	'battle-singers',
	'challenge-self',
	'already-battle',
	'no-challenge',
	'not-for-you',
	'roulette-off',
	'no-songs',
	'no-singers',
	'nothing-queued',
	'no-passes',
	'cannot-pass',
	'teams-off',
	'no-such-team',
	'host-picks-teams',
	'no-team',
	'twists-off',
	'no-twists',
	'song-taken',
	'playlist-gone',
	'playlist-name',
	'playlists-full',
	'playlist-full'
] as const;

export type RoomErrorReason = (typeof ROOM_ERRORS)[number];

/** A refusal: the reason, and for `delay-heard` how many of the 4 beeps the mic heard. */
export interface RoomError {
	reason: RoomErrorReason;
	heard?: number;
}

export function isRoomErrorReason(value: unknown): value is RoomErrorReason {
	return typeof value === 'string' && (ROOM_ERRORS as readonly string[]).includes(value);
}
