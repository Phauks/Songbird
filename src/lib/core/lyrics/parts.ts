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
 * an automatic guess from the recording would be a later, optional step.
 *
 * The rules and thresholds below are our own first design. Pure TypeScript.
 */
import { sameSinger } from '../room/queue.ts';
import { foldForSearch } from '../languages/text.ts';

export type PartId = string;

/** Most parts a song can have; also the most letters we hand out. */
export const MAX_PARTS = 8;

export interface SongPart {
	id: PartId;
	/**
	 * Who the part belongs to in the song, such as "Ivy" or a character's name, or empty. Screens
	 * show "Ivy's part" or "Part A" in their own language (messages parts_named and parts_letter).
	 */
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

/** Where parts came from: saved by the host, the lyrics source's own singer labels, a rule, a guess. */
export type PartsSource = 'saved' | 'lyrics' | 'rule' | 'guess' | 'none';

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
	/** Who sings the line in the recording, by name, when the lyrics source marks it (ports.ts TimedLine). */
	singers?: string[];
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
	return partIds(count).map((id, i) => ({ id, label: singers[i] ?? '' }));
}

/** Everyone sings every line: the starting point for a solo song or before any rule runs. */
export function everyoneParts(lines: readonly PartLine[], parts: SongPart[] = []): SongParts {
	return { version: 1, parts, lines: lines.map((l) => ({ text: l.text, parts: [] })), source: 'none' };
}

const fold = foldForSearch;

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

const EVERYONE_WORDS = /^(all|both|everyone|together|tutti|group|chorus)$/;

/**
 * The singers a section label names, in order, as written after the colon: "Verse 1: Danny"
 * gives ["Danny"], "Pre-Chorus: Danny, Sandy & Both" gives ["Danny", "Sandy", "Both"]. Lyrics sites
 * label sections this way (Genius does on duets, as Trevor's example from "You're the One That
 * I Want" shows, using the characters' names); LRCLIB does not.
 */
export function namesIn(section: string | undefined): string[] {
	if (!section) return [];
	const colon = section.indexOf(':');
	if (colon === -1) return [];
	return section
		.slice(colon + 1)
		.split(/\s*(?:,|&|\+|\/|\(|\band\b|\bwith\b)\s*/i)
		.map((name) => name.replace(/[[\]()]/g, '').trim())
		.filter(Boolean);
}

/**
 * Parts named after the singers the section labels mention, in order of first appearance
 * (labels "Danny", "Sandy"). Empty when no label names a singer.
 */
export function partsFromLabels(lines: readonly PartLine[]): SongPart[] {
	const names: string[] = [];
	for (const line of lines)
		for (const name of namesIn(line.section))
			if (!EVERYONE_WORDS.test(fold(name)) && !names.some((other) => fold(other) === fold(name))) names.push(name);
	return makeParts(names.length, names);
}

function partNamed(name: string, parts: readonly SongPart[]): PartId | null {
	const key = fold(name);
	const part = parts.find((p) => p.label !== '' && fold(p.label) === key);
	return part ? part.id : null;
}

/**
 * What a section label says about who sings: one part ("Verse 1: Danny"), several together
 * ("Chorus: Danny & Sandy", which `together` returns as all of them), or a list to take turns in
 * ("Pre-Chorus: Danny, Sandy & Both": three or more names, or names plus "Both"). Null when the
 * label names nobody we know.
 */
export function labelTurns(section: string | undefined, parts: readonly SongPart[]): { together: PartId[] } | { turns: PartId[][] } | null {
	const names = namesIn(section);
	if (names.length === 0) return null;
	const seq = names.map((name) => (EVERYONE_WORDS.test(fold(name)) ? [] : partNamed(name, parts) === null ? null : [partNamed(name, parts)!]));
	if (seq.some((ids) => ids === null)) return null;
	const ids = seq as PartId[][];
	if (ids.length === 1) return { together: ids[0] };
	const everyoneListed = ids.some((list) => list.length === 0);
	if (ids.length === 2 && !everyoneListed) return { together: ids.flat() };
	return { turns: ids };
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
	const block = blocks(lines);
	const ids = parts.map((p) => p.id);
	const turn = new Map<number, number>();
	return {
		version: 1,
		parts,
		source: 'rule',
		lines: lines.map((line, i) => {
			const said = labelTurns(line.section, parts);
			if (said && 'together' in said) return { text: line.text, parts: said.together };
			if (said && 'turns' in said) {
				// Take turns in the order the label lists; when it lists Both or All, that comes last,
				// so the section's last line goes to everyone. Our own reading of such labels: unsure.
				let first = i;
				while (first > 0 && lines[first - 1].section === line.section && block[first - 1] === block[i]) first--;
				let last = i;
				while (last < lines.length - 1 && lines[last + 1].section === line.section && block[last + 1] === block[i]) last++;
				const k = i - first;
				const everyoneLast = said.turns[said.turns.length - 1].length === 0;
				const cycle = everyoneLast ? said.turns.slice(0, -1) : said.turns;
				const parts = everyoneLast && i === last && last > first ? [] : cycle[k % cycle.length];
				return { text: line.text, parts, unsure: true };
			}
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
	const source = ['saved', 'lyrics', 'rule', 'guess', 'none'].includes(v.source as string) ? (v.source as PartsSource) : 'saved';
	return { version: 1, parts, lines, source };
}

/** A timed lyric line as the song package keeps it (lyrics.json), enough to work out parts. */
export interface PartSourceLine {
	text?: string;
	section?: string;
	singers?: string[];
	words: { text: string; start: number; end: number }[];
}

/** The lines the part rules need, from timed lyrics: text, start, end and section label. */
export function partLines(lines: readonly PartSourceLine[]): PartLine[] {
	return lines.map((line) => {
		const words = line.words;
		return {
			text: line.text ?? words.map((w) => w.text).join(' '),
			start: words[0]?.start ?? 0,
			end: words[words.length - 1]?.end ?? 0,
			section: line.section,
			...(line.singers?.length ? { singers: line.singers } : {})
		};
	});
}

/**
 * Parts from the recording's own singers, when the lyrics source marks who sings each line (Unison,
 * lyrics/src/unison.rs): one part per singer, named after them, in the order they first sing alone.
 * A line every singer sings is everyone's; a line with no label is everyone's and unsure. Null when
 * the lyrics name fewer than two singers, since a solo song has no parts.
 */
export function partsFromSingers(lines: readonly PartLine[]): SongParts | null {
	const names: string[] = [];
	const add = (name: string) => {
		if (!names.some((other) => fold(other) === fold(name))) names.push(name);
	};
	for (const line of lines) if (line.singers?.length === 1) add(line.singers[0]);
	for (const line of lines) for (const name of line.singers ?? []) add(name);
	if (names.length < 2) return null;
	const parts = makeParts(names.length, names);
	return {
		version: 1,
		parts,
		source: 'lyrics',
		lines: lines.map((line) => {
			if (!line.singers?.length) return { text: line.text, parts: [], unsure: true };
			const ids = [...new Set(line.singers.map((name) => partNamed(name, parts)).filter((id): id is PartId => id !== null))];
			return { text: line.text, parts: ids.length === parts.length ? [] : ids };
		})
	};
}

/**
 * The parts to use for a song, best source first: parts saved for this song, then the singers the
 * lyrics source marks on each line, then section labels that name singers, then taking turns by
 * verse with everyone on the chorus, one part per singer.
 * A solo song (one singer, nothing saved) is everyone's.
 */
export function partsFor(lines: readonly PartLine[], saved: SongParts | null, singers: number): SongParts {
	if (saved) return attachParts(saved, lines);
	const sung = partsFromSingers(lines);
	if (sung) return sung;
	const named = partsFromLabels(lines);
	if (named.length > 1) return takeTurnsByVerse(lines, named);
	if (singers < 2) return everyoneParts(lines);
	return takeTurnsByVerse(lines, makeParts(singers));
}

/** How the parts editor cycles a line's tag: A, B, ..., everyone together, then back to A. */
export function nextTag(song: SongParts, current: readonly PartId[]): PartId[] {
	const ids = song.parts.map((p) => p.id);
	if (current.length === 0) return ids.slice(0, 1);
	if (current.length === 1) {
		const i = ids.indexOf(current[0]);
		return i >= 0 && i + 1 < ids.length ? [ids[i + 1]] : [];
	}
	return ids.slice(0, 1);
}

/** For each line, the singer slots singing each word, for lines that switch part mid-line. */
export function wordSlots(song: SongParts, cast: PartId[][], line: number, words: number): number[][] {
	const parts = song.lines[line];
	if (!parts) return [];
	return Array.from({ length: words }, (_, k) => cast.flatMap((_, slot) => (sings(cast, slot, parts, k) ? [slot] : [])));
}

/**
 * What live scoring needs for one queue entry: for each singer by name, the stretches of the song
 * they sing. A solo song, a singer not in the entry, or a song with no timed lyrics scores the whole
 * song (undefined), so nobody loses notes the lyrics do not cover.
 */
export function singerRanges(
	singers: readonly string[],
	cast: Cast | undefined,
	lines: readonly PartSourceLine[],
	saved: SongParts | null
): (singer: string) => [number, number][] | undefined {
	if (singers.length < 2 || lines.length === 0) return () => undefined;
	const song = partsFor(partLines(lines), saved, singers.length);
	const full = castFor(singers.length, song.parts, cast);
	const bySlot = singers.map((_, slot) => singingRanges(song, lines, full, slot));
	return (singer) => {
		const slot = singers.findIndex((name) => sameSinger(name, singer));
		return slot < 0 ? undefined : bySlot[slot];
	};
}

/**
 * Each line's one singer by name, or null for a shared, split or unsure line: for scoring each
 * singer on their own note track where two sing at once (singing/two-voices.ts).
 */
export function lineSingers(
	singers: readonly string[],
	cast: Cast | undefined,
	lines: readonly PartSourceLine[],
	saved: SongParts | null
): (line: number) => string | null {
	if (singers.length < 2 || lines.length === 0) return () => null;
	const song = partsFor(partLines(lines), saved, singers.length);
	const full = castFor(singers.length, song.parts, cast);
	return (line) => {
		const slot = soloSlot(song, full, line, lines[line]?.words.length ?? 0);
		return slot === null ? null : (singers[slot] ?? null);
	};
}

/** Who sings a line, for tagging it on screens. */
export interface LineWho {
	/** Singer slots singing the line's first word. */
	slots: number[];
	/** Everyone sings it (an everyone line, or every singer's part is on it). */
	everyone: boolean;
	/** For a line that switches part mid-line: the slots singing each word. */
	words?: number[][];
}

/** Who sings line `line` (with `words` words) of a song, given each singer's parts. */
export function whoSings(song: SongParts, cast: PartId[][], line: number, words: number): LineWho | null {
	const parts = song.lines[line];
	if (!parts) return null;
	const slots = cast.flatMap((_, slot) => (sings(cast, slot, parts) ? [slot] : []));
	const switches = parts.switchAt !== undefined && parts.switchAt < words;
	const everyone = !switches && (parts.parts.length === 0 || slots.length === cast.length);
	return switches ? { slots, everyone, words: wordSlots(song, cast, line, words) } : { slots, everyone };
}

/**
 * The one singer slot that sings a whole line alone, or null for a shared, split, unsure or
 * unmarked line. Used to colour the two note tracks where two singers sing at once.
 */
export function soloSlot(song: SongParts, cast: PartId[][], line: number, words: number): number | null {
	if (song.source === 'lyrics' && song.lines[line]?.unsure) return null;
	const who = whoSings(song, cast, line, words);
	return who && !who.everyone && !who.words && who.slots.length === 1 ? who.slots[0] : null;
}
