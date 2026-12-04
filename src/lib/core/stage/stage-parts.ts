import type { DisplaySettings } from '../room/queue.ts';

/** The parts of the TV the host can hide, from the TV display card (mockup approved 2026-12-04). */
export interface StageParts {
	upNext: boolean;
	joinCode: boolean;
	roomCode: boolean;
	phones: boolean;
	facts: boolean;
}

/**
 * Which parts of the TV show right now. The scan code follows the host's choice (always, only
 * while no song plays, or never), and tapping the room code on the host page shows it until
 * `shownUntil` (server ms) whatever the choice.
 */
export function stageParts(
	display: Pick<DisplaySettings, 'upNext' | 'joinCode' | 'roomCode' | 'phones' | 'facts'>,
	singing: boolean,
	shownUntil: number,
	now: number
): StageParts {
	const joinCode = now < shownUntil || display.joinCode === 'always' || (display.joinCode === 'between' && !singing);
	return { upNext: display.upNext, joinCode, roomCode: display.roomCode, phones: display.phones, facts: display.facts };
}
