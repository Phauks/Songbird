/**
 * When the room server updates the song downloader (yt-dlp) by itself: after a song fails to
 * download in a way a newer yt-dlp fixes (`ytdlp-outdated` in problems.ts), if the host left
 * "Update the downloader by itself when YouTube downloads stop working" on (approved Updates
 * mockup, 2026-12-03), and not more than once in a while, so a fault an update can't fix never
 * turns into a loop. The failed songs are then tried again.
 */
import type { ProblemCode } from '../errors/problems.ts';

/** At most one automatic update this often. Our own choice: nightly builds come out once a day. */
export const AUTO_UPDATE_GAP_MS = 30 * 60_000;

/** The songs whose download failed in a way a newer downloader should fix (song prep's problem code). */
export function outdatedFailures(statuses: readonly { songId: string; step: string; problem?: ProblemCode }[]): string[] {
	return statuses.filter((status) => status.step === 'failed' && status.problem === 'ytdlp-outdated').map((status) => status.songId);
}

export function autoUpdateDue(on: boolean, failures: number, lastTry: number | null, now: number): boolean {
	if (!on || failures === 0) return false;
	return lastTry === null || now - lastTry >= AUTO_UPDATE_GAP_MS;
}
