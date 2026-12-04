/**
 * The moves a queued song's "..." menu offers (approved queue row mockup, Trevor 2026-12-04:
 * "add ... menu to songs in queue to delete, move to top, move to bottom"). Each is the index the
 * `move` message sends; a move that would not change the order is left out.
 */
export type QueueMove = 'top' | 'up' | 'down' | 'bottom';

export function queueMoves(index: number, length: number): { move: QueueMove; toIndex: number }[] {
	if (index < 0 || index >= length) return [];
	const last = length - 1;
	const moves: { move: QueueMove; toIndex: number }[] = [];
	if (index > 1) moves.push({ move: 'top', toIndex: 0 });
	if (index > 0) moves.push({ move: 'up', toIndex: index - 1 });
	if (index < last) moves.push({ move: 'down', toIndex: index + 1 });
	if (index < last - 1) moves.push({ move: 'bottom', toIndex: last });
	return moves;
}
