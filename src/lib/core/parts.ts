/**
 * Duet and group parts: who sings which lyric line.
 *
 * A song has parts (A, B, C and so on) plus Everyone. Each lyric line belongs to some parts, or
 * to everyone when its list is empty; a line can also switch part from one word on ("tell me
 * where you're going, / tell me where you've been"). Parts are saved per song, keyed by line
 * index and line text, so re-running lyric alignment does not lose them.
 *
 * Where parts come from (Trevor, 2026-12-03: "Duets or more"): saved parts first, then simple
 * rules here (take turns by verse or by line, everyone on repeated lines), then hand edits on
 * the admin screen or a phone. Lyrics databases do not mark parts (our own check of LRCLIB on
 * 2026-12-03: no part labels in 40 results for three duets), and published singer diarization
 * still gets about 28% of lines wrong in groups (Ng, arXiv 2611.33247, line accuracy 72.4%), so
 * an automatic guess from the recording is a later, optional `PartGuesser` adapter.
 *
 * The rules and thresholds below are our own first design. Pure TypeScript.
 */
import { sameSinger } from './queue.ts';

export type PartId = string;

/** Most parts a song can have; also the most letters we hand out. */
export const MAX_PARTS = 8;

export interface SongPart {
	id: PartId;
	/** "Ivy's part" when the catalogue names the singers, else "Part A". */
	label: string;
}

export interface LineParts {
	/** The line's text when the parts were set, to re-attach them after lyrics change. */
	text: string;
	/** Parts singing the line; empty means everyone. */
	parts: PartId[];
	/** The line switches part at this word index (0-based) to `then`. */
	switchAt?: number;
	then?: PartId[];
	/** A guess the host should check. */
	unsure?: boolean;
}

export type PartsSource = 'saved' | 'rule' | 'guess' | 'none';

export interface SongParts {
	version: 1;
	parts: SongPart[];
	/** One entry per lyric line, in order. */
	lines: LineParts[];
	source: PartsSource;
}

/** The bits of a lyric line the rules need: its text, when it is sung, and any section label. */
export interface PartLine {
	text: string;
	/** Seconds on the song's timeline. */
	start: number;
	end: number;
	/** A label the lyrics carried before this line, such as "Chorus" or "Verse 2: Theo". */
	section?: string;
}

export function partIds(count: number): PartId[] {
	const n = Math.max(0, Math.min(MAX_PARTS, Math.floor(count)));
	return Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i));
}

/**
 * Parts for a song. `singers` are the catalogue's main artists (Deezer lists each lead artist
 * with role "Main", for example both on a duet), used to name the parts.
 */
export function makeParts(count: number, singers: readonly string[] = []): SongPart[] {
	return partIds(count).map((id, i) => ({ id, label: singers[i] ? `${singers[i]}'s part` : `Part ${id}` }));
}

/** Everyone sings every line: the starting point for a solo song or before any rule runs. */
export function everyoneParts(lines: readonly PartLine[], parts: SongPart[] = []): SongParts {
	return { version: 1, parts, lines: lines.map((l) => ({ text: l.text, parts: [] })), source: 'none' };
}

const fold = (text: string) =>
	text
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

/** A label naming a chorus, hook or refrain. */
export function isChorus(section: string | undefined): boolean {
	return !!section && /\b(chorus|hook|refrain)\b/i.test(section);
}

/**
 * Lines that are sung more than once in the song (our stand-in for the chorus when the lyrics
 * carry no labels), plus any line under a chorus label.
 */
export function repeatedLines(lines: readonly PartLine[]): boolean[] {
	const counts = new Map<string, number>();
	for (const l of lines) {
		const key = fold(l.text);
		if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return lines.map((l) => isChorus(l.section) || (counts.get(fold(l.text)) ?? 0) > 1);
}

/** A gap this long between lines starts a new verse when the lyrics have no labels (our choice). */
export const VERSE_GAP_SECONDS = 4;

/**
 * Splits lines into blocks (verses and choruses): a new block at each section label, at each
 * gap of VERSE_GAP_SECONDS or more, and wherever lines switch between repeated and not.
 */
export function blocks(lines: readonly PartLine[]): number[] {
	const repeated = repeatedLines(lines);
	const out: number[] = [];
	let block = -1;
	lines.forEach((line, i) => {
		const prev = lines[i - 1];
		const starts =
			i === 0 ||
			line.section !== undefined && line.section !== prev.section ||
			line.start - prev.end >= VERSE_GAP_SECONDS ||
			repeated[i] !== repeated[i - 1];
		if (starts) block++;
		out.push(block);
	});
	return out;
}

/** Finds the parts a section label names, such as "Verse 2: Theo" or "Chorus: Ivy & Theo". */
export function partsNamedIn(section: string | undefined, parts: readonly SongPart[]): PartId[] | null {
	if (!section) return null;
	const colon = section.indexOf(':');
	if (colon === -1) return null;
	const who = fold(section.slice(colon + 1));
	if (!who) return null;
	if (/\b(all|both|everyone|together)\b/.test(who)) return [];
	const named = parts.filter((p) => {
		const name = fold(p.label.replace(/'s part$/, ''));
		return name && !name.startsWith('part ') && new RegExp(`\\b${name}\\b`).test(who);
	});
	return named.length ? named.map((p) => p.id) : null;
}

export interface RuleOptions {
	/** Everyone sings repeated lines and chorus-labelled lines. */
	everyoneOnChorus: boolean;
}

function byRule(
	lines: readonly PartLine[],
	parts: SongPart[],
	unit: (i: number) => number,
	options: RuleOptions
): SongParts {
	const repeated = repeatedLines(lines);
	const ids = parts.map((p) => p.id);
	const turn = new Map<number, number>();
	return {
		version: 1,
		parts,
		source: 'rule',
		lines: lines.map((line, i) => {
			const named = partsNamedIn(line.section, parts);
			if (named) return { text: line.text, parts: named };
			if (ids.length === 0 || (options.everyoneOnChorus && repeated[i])) return { text: line.text, parts: [] };
			const u = unit(i);
			if (!turn.has(u)) turn.set(u, turn.size);
			return { text: line.text, parts: [ids[turn.get(u)! % ids.length]] };
		})
	};
}

/** Parts take turns verse by verse (a section label naming a singer wins). */
export function takeTurnsByVerse(lines: readonly PartLine[], parts: SongPart[], options: RuleOptions = { everyoneOnChorus: true }): SongParts {
	const block = blocks(lines);
	const repeated = repeatedLines(lines);
	// Choruses sung by everyone do not use up a turn.
	return byRule(lines, parts, (i) => (options.everyoneOnChorus && repeated[i] ? -1 : block[i]), options);
}

/** Parts take turns line by line. */
export function takeTurnsByLine(lines: readonly PartLine[], parts: SongPart[], options: RuleOptions = { everyoneOnChorus: true }): SongParts {
	return byRule(lines, parts, (i) => i, options);
}

/**
 * Re-attaches saved parts to the current lyrics. A line keeps its parts when the line at the same
 * index has the same text; otherwise the next unused saved line with that text is used. Lines
 * that match nothing go to everyone and are marked unsure.
 */
export function attachParts(saved: SongParts, lines: readonly PartLine[]): SongParts {
	const used = new Set<number>();
	const out = lines.map((line, i): LineParts => {
		const key = fold(line.text);
		let match = saved.lines[i] && !used.has(i) && fold(saved.lines[i].text) === key ? i : -1;
		if (match === -1) match = saved.lines.findIndex((l, j) => !used.has(j) && fold(l.text) === key);
		if (match === -1) return { text: line.text, parts: [], unsure: true };
		used.add(match);
		return { ...saved.lines[match], text: line.text };
	});
	return { ...saved, lines: out };
}

/** Sets one line's parts by hand; a hand edit is never unsure. */
export function setLineParts(song: SongParts, line: number, parts: PartId[], switchAt?: number, then?: PartId[]): SongParts {
	if (line < 0 || line >= song.lines.length) return song;
	const known = new Set(song.parts.map((p) => p.id));
	const clean = (ids: PartId[]) => [...new Set(ids.filter((id) => known.has(id)))];
	const lines = song.lines.map((l, i) => {
		if (i !== line) return l;
		const next: LineParts = { text: l.text, parts: clean(parts) };
		if (switchAt !== undefined && switchAt > 0 && then) {
			next.switchAt = Math.floor(switchAt);
			next.then = clean(then);
		}
		return next;
	});
	return { ...song, lines, source: 'saved' };
}

/** Which parts sing word `word` of a line. */
export function partsAt(line: LineParts, word: number): PartId[] {
	return line.switchAt !== undefined && word >= line.switchAt && line.then ? line.then : line.parts;
}

/**
 * Who sings which parts in one queue entry. Index i is singersOf(entry)[i]; an empty list means
 * "Everyone lines only", and null means not chosen, so the default applies: singer i takes part
 * i, more singers than parts share round-robin, and fewer singers each take several parts.
 */
export type Cast = (PartId[] | null)[];

export function defaultCast(singers: number, parts: readonly SongPart[]): PartId[][] {
	const ids = parts.map((p) => p.id);
	if (singers <= 0) return [];
	if (ids.length === 0) return Array.from({ length: singers }, () => []);
	return Array.from({ length: singers }, (_, s) =>
		singers >= ids.length ? [ids[s % ids.length]] : ids.filter((_, p) => p % singers === s)
	);
}

/** The cast to use: the entry's own where set, the default otherwise. */
export function castFor(singers: number, parts: readonly SongPart[], saved?: Cast): PartId[][] {
	const fallback = defaultCast(singers, parts);
	const known = new Set(parts.map((p) => p.id));
	return fallback.map((d, i) => saved?.[i]?.filter((id) => known.has(id)) ?? d);
}

/**
 * When the host changes who sings, parts follow the people, like mics (carryMics in queue.ts):
 * a singer still in the song keeps their parts, a new singer in a replaced singer's slot takes
 * that singer's parts, and anyone else starts unchosen (null, so the default applies).
 */
export function carryCast(before: readonly string[], cast: Cast | undefined, after: readonly string[]): Cast | undefined {
	if (!cast) return undefined;
	const isIn = (names: readonly string[], name: string) => names.some((other) => sameSinger(other, name));
	return after.map((name, i) => {
		const was = before.findIndex((other) => sameSinger(other, name));
		if (was !== -1) return cast[was] ?? null;
		const old = before[i];
		return old !== undefined && !isIn(after, old) ? cast[i] ?? null : null;
	});
}

/** Whether a singer (by slot) sings a line's word: their parts include it, or it is everyone's. */
export function sings(cast: PartId[][], slot: number, line: LineParts, word = 0): boolean {
	const parts = partsAt(line, word);
	if (parts.length === 0) return true;
	return (cast[slot] ?? []).some((id) => parts.includes(id));
}

export interface TimedPartLine {
	words: { start: number; end: number }[];
}

/**
 * The stretches of song time a singer sings, merged: what their score counts. Lines with no
 * word timings are skipped.
 */
export function singingRanges(song: SongParts, timed: readonly TimedPartLine[], cast: PartId[][], slot: number): [number, number][] {
	const ranges: [number, number][] = [];
	song.lines.forEach((line, i) => {
		const words = timed[i]?.words ?? [];
		words.forEach((w, k) => {
			if (!sings(cast, slot, line, k)) return;
			const last = ranges[ranges.length - 1];
			if (last && w.start <= last[1] + 0.05) last[1] = Math.max(last[1], w.end);
			else ranges.push([w.start, w.end]);
		});
	});
	return ranges;
}

/** A part id as sent over the network: one letter, A to H. */
export function isPartId(value: unknown): value is PartId {
	return typeof value === 'string' && /^[A-H]$/.test(value);
}

/** Checks a parts file read from disk or the network; anything malformed gives null. */
export function parseSongParts(value: unknown): SongParts | null {
	if (typeof value !== 'object' || value === null) return null;
	const v = value as Record<string, unknown>;
	if (v.version !== 1 || !Array.isArray(v.parts) || !Array.isArray(v.lines)) return null;
	if (v.parts.length > MAX_PARTS) return null;
	const parts: SongPart[] = [];
	for (const p of v.parts as unknown[]) {
		const part = p as Record<string, unknown>;
		if (!isPartId(part?.id) || typeof part.label !== 'string') return null;
		parts.push({ id: part.id, label: part.label.slice(0, 40) });
	}
	const known = new Set(parts.map((p) => p.id));
	const ids = (x: unknown) => (Array.isArray(x) && x.every((id) => typeof id === 'string' && known.has(id)) ? (x as string[]) : null);
	const lines: LineParts[] = [];
	for (const l of v.lines as unknown[]) {
		const line = l as Record<string, unknown>;
		const own = ids(line?.parts);
		if (typeof line?.text !== 'string' || !own) return null;
		const out: LineParts = { text: line.text, parts: own };
		if (line.switchAt !== undefined) {
			const then = ids(line.then);
			if (!Number.isInteger(line.switchAt) || (line.switchAt as number) < 1 || !then) return null;
			out.switchAt = line.switchAt as number;
			out.then = then;
		}
		if (line.unsure === true) out.unsure = true;
		lines.push(out);
	}
	const source = ['saved', 'rule', 'guess', 'none'].includes(v.source as string) ? (v.source as PartsSource) : 'saved';
	return { version: 1, parts, lines, source };
}
