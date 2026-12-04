/**
 * Wording and colours for song parts (duets and groups, src/lib/core/lyrics/parts.ts), shared by the
 * stage, admin and phone screens. Approved duet mockups, 2026-12-03.
 */
import { whoSings, type PartId, type SongPart, type SongParts } from '#lib/core/lyrics/parts.ts';
import { m } from '#lib/paraglide/messages.js';
import { joinNames } from './library-format.ts';

/** Who sings one line, ready to draw. */
export interface LineTag {
	/** Singer names ("Maya", "Maya and Jonah"), or "Everyone". */
	label: string;
	/** The colour of the line's singer (the first, when several sing it). */
	color: string;
	/** Everyone sings: one dot per singer colour. */
	dots: string[];
	everyone: boolean;
	/** For a duet shown on two sides: the side of the line's singer, else the middle. */
	side: 'start' | 'middle' | 'end';
	/** For a line that switches singer mid-line, each word's colour (null for words everyone sings). */
	wordColors?: (string | null)[];
}

/** Lines that are nobody's (their part is not cast to anyone): shown, but quiet. */
const NOBODY = '#8f80ad';

/** "Ivy's part" or "Part A". */
export function partName(part: SongPart): string {
	return part.label ? m.parts_named({ name: part.label }) : m.parts_letter({ letter: part.id });
}

/** A part in a menu: "Part A · Ivy's lines" or "Part A". */
export function partOption(part: SongPart): string {
	return part.label ? m.parts_option_named({ letter: part.id, name: part.label }) : m.parts_letter({ letter: part.id });
}

/** The parts a singer takes, by name: "Ivy's part", "Everyone lines only". */
export function castName(song: SongParts, ids: readonly PartId[]): string {
	if (ids.length === 0) return m.parts_everyone_only();
	return joinNames(song.parts.filter((p) => ids.includes(p.id)).map(partName));
}

/**
 * Tags for the given lines: who sings each, in their colour. `singers` are the queue entry's
 * singers in order, with the colours the stage gives them.
 */
export function lineTags(
	song: SongParts,
	cast: PartId[][],
	singers: readonly { name: string; color: string }[],
	lines: readonly { index: number; words: number }[]
): Map<number, LineTag> {
	const tags = new Map<number, LineTag>();
	const colorOf = (slots: number[]) => (slots.length === 1 ? singers[slots[0]]?.color : null) ?? null;
	for (const { index, words } of lines) {
		const who = whoSings(song, cast, index, words);
		if (!who) continue;
		const names = who.slots.map((slot) => singers[slot]?.name).filter((name): name is string => !!name);
		const label = who.everyone ? m.parts_everyone() : names.length ? joinNames(names) : nobodyLabel(song, index);
		tags.set(index, {
			label,
			color: names.length ? (singers[who.slots[0]]?.color ?? NOBODY) : NOBODY,
			dots: who.everyone ? singers.map((s) => s.color) : [],
			everyone: who.everyone,
			side: singers.length !== 2 || who.everyone ? 'middle' : who.slots.length === 1 ? (who.slots[0] === 0 ? 'start' : 'end') : 'middle',
			wordColors: who.words?.map(colorOf)
		});
	}
	return tags;
}

/** A line whose part nobody took: named after its part, so the host can see what is missing. */
function nobodyLabel(song: SongParts, index: number): string {
	const ids = song.lines[index]?.parts ?? [];
	return joinNames(song.parts.filter((p) => ids.includes(p.id)).map(partName));
}
