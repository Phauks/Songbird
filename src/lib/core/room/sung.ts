/**
 * Songs already sung stay in the host's queue (Trevor, 2026-12-05: "When a room is active, you
 * should be able to see the older done songs in the queue, not put them to history"; "put the
 * played songs beneath the up next ones"). The room keeps them in `history`, newest first
 * (queue.ts advance()); the Queue card shows them under Up next in that order, the latest few
 * open and the earlier ones folded.
 */
import type { QueueEntry } from './queue.ts';

/** How many of the latest sung songs show while the earlier ones are folded. */
export const SUNG_SHOWN = 3;

/** The sung songs to show (newest first), and how many earlier ones are folded away. */
export function foldSung(sung: readonly QueueEntry[], open: boolean, shown = SUNG_SHOWN): { rows: QueueEntry[]; earlier: number } {
	if (open || sung.length <= shown) return { rows: [...sung], earlier: 0 };
	return { rows: sung.slice(0, shown), earlier: sung.length - shown };
}
