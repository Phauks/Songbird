/**
 * Keeping a list of suggestions steady while it grows (Trevor, 2026-12-09: room suggestions should
 * load more at the bottom). The room ranks the whole list again each time it answers, and a longer
 * list or a song found outside would otherwise push the rows a person is reading out of place.
 * Pure TypeScript.
 */

/**
 * The rows in the order to show them: songs already on screen (`shown`, their keys in order) keep
 * their places, new songs go to the end in the room's order, and songs the room no longer lists
 * leave.
 */
export function steadyOrder<T extends { key: string }>(shown: readonly string[], rows: readonly T[]): T[] {
	const byKey = new Map<string, T>();
	for (const row of rows) if (!byKey.has(row.key)) byKey.set(row.key, row);
	const out: T[] = [];
	for (const key of shown) {
		const row = byKey.get(key);
		if (!row) continue;
		out.push(row);
		byKey.delete(key);
	}
	out.push(...byKey.values());
	return out;
}
