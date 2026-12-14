/**
 * Keeps what did not change. A value worked out again every frame (from the song clock, say) is a
 * new object each time, even where nothing in it changed, and Svelte runs again everything that
 * reads a value that is not the same object as before (Svelte compares with `===`:
 * https://svelte.dev/docs/svelte/$derived). `steady` hands back the old object, or the old parts of
 * it, wherever the new one holds the same values, so only what really changed updates the page.
 * Our own helper (thread "Cut Soundstage CPU use per frame", 2026-12-14). Pure TypeScript.
 *
 * It looks inside arrays, plain objects and Maps; anything else is the same only when `Object.is`
 * says so.
 */

function plain(value: unknown): value is Record<string, unknown> {
	if (value === null || typeof value !== 'object') return false;
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/**
 * `next`, with every part that equals the same part of `prev` replaced by `prev`'s own: `prev` itself
 * when all of it is the same, and `next` itself when none of it is.
 */
export function steady<T>(prev: T | undefined, next: T): T {
	if (Object.is(prev, next) || prev === undefined) return next;
	if (Array.isArray(prev) && Array.isArray(next)) {
		let same = prev.length === next.length;
		let reused = false;
		const out = next.map((item, i) => {
			const kept = i < prev.length ? steady(prev[i], item) : item;
			if (!Object.is(kept, prev[i])) same = false;
			if (!Object.is(kept, item)) reused = true;
			return kept;
		});
		return (same ? prev : reused ? out : next) as T;
	}
	if (prev instanceof Map && next instanceof Map) {
		let same = prev.size === next.size;
		let reused = false;
		const out = new Map();
		for (const [key, value] of next) {
			const kept = prev.has(key) ? steady(prev.get(key), value) : value;
			if (!prev.has(key) || !Object.is(kept, prev.get(key))) same = false;
			if (!Object.is(kept, value)) reused = true;
			out.set(key, kept);
		}
		return (same ? prev : reused ? out : next) as T;
	}
	if (plain(prev) && plain(next)) {
		const keys = Object.keys(next);
		let same = keys.length === Object.keys(prev).length;
		let reused = false;
		const out: Record<string, unknown> = {};
		for (const key of keys) {
			const kept = key in prev ? steady(prev[key], next[key]) : next[key];
			if (!(key in prev) || !Object.is(kept, prev[key])) same = false;
			if (!Object.is(kept, next[key])) reused = true;
			out[key] = kept;
		}
		return (same ? prev : reused ? out : next) as T;
	}
	return next;
}

/** A function that passes each new value through `steady` with the one it gave last. */
export function keeper<T>(): (next: T) => T {
	let last: T | undefined;
	return (next) => (last = steady(last, next));
}
