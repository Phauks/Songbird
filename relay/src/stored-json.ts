/**
 * Keeps one JSON value in a Durable Object's storage, split into pieces, since a stored value
 * may be at most 2 MB (https://developers.cloudflare.com/durable-objects/platform/limits/) and a
 * host's history can grow past that. The pieces and their count are written in one `put`, which
 * Durable Objects apply all at once.
 */

/** Characters per piece: well under 2 MB even when every character takes 3 bytes. */
export const PIECE = 500_000;
/** Most pieces one `put` may hold together with the count (128 keys a call, same page). */
const MAX_PIECES = 120;

export async function readJson(storage: DurableObjectStorage, name: string): Promise<unknown> {
	const count = await storage.get<number>(`${name}:pieces`);
	if (!count) return null;
	const keys = Array.from({ length: count }, (_, i) => `${name}:${i}`);
	const pieces = await storage.get<string>(keys);
	let text = '';
	for (const key of keys) {
		const piece = pieces.get(key);
		if (piece === undefined) return null;
		text += piece;
	}
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}

export async function writeJson(storage: DurableObjectStorage, name: string, value: unknown): Promise<void> {
	const text = JSON.stringify(value);
	const count = Math.max(1, Math.ceil(text.length / PIECE));
	if (count > MAX_PIECES) throw new Error(`${name} is too large to keep (${text.length} characters)`);
	const before = (await storage.get<number>(`${name}:pieces`)) ?? 0;
	const entries: Record<string, unknown> = { [`${name}:pieces`]: count };
	for (let i = 0; i < count; i++) entries[`${name}:${i}`] = text.slice(i * PIECE, (i + 1) * PIECE);
	await storage.put(entries);
	if (before > count) await storage.delete(Array.from({ length: before - count }, (_, i) => `${name}:${count + i}`));
}
