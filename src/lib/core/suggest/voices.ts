/**
 * Every singer's voice, kept by name: what suggestions learn from scored singing and from the
 * optional range check. The room keeps one VoiceBook in the host's object (relay/src/suggestions.ts); the
 * host picks whether it lasts between nights or only for tonight (approved Admin Suggestions
 * mockup, 2026-12-03), and can forget any singer.
 *
 * Pure TypeScript, no DOM.
 */
import { normalizeName } from '../room/queue.ts';
import { foldForSearch } from '../languages/text.ts';
import {
	addPerformance,
	emptyVoice,
	parseVoice,
	summarizeVoice,
	voiceFromRangeCheck,
	type Performance,
	type SingerVoice,
	type VoiceSummary
} from './singer-profile.ts';

export const VOICE_BOOK_VERSION = 1;

export interface SingerEntry {
	/** The name as they typed it last. */
	name: string;
	voice: SingerVoice;
	/** Scored songs learned from. */
	songs: number;
	/** Whether a range check seeded the voice. */
	rangeCheck: boolean;
	/** Song keys they tapped "Not for me" on, newest first. */
	notForMe: string[];
}

export interface VoiceBook {
	v: typeof VOICE_BOOK_VERSION;
	singers: Record<string, SingerEntry>;
}

export type Remember = 'night' | 'always';

/** Most "Not for me" songs kept per singer. */
export const MAX_NOT_FOR_ME = 200;
/** Most singers kept; the least recently heard go first. */
export const MAX_SINGERS = 500;

/** The key a singer is kept under: their name folded, so "Ana" and "ana " are one person. */
export function singerId(name: string): string {
	return foldForSearch(normalizeName(name));
}

export function emptyBook(): VoiceBook {
	return { v: VOICE_BOOK_VERSION, singers: {} };
}

/** Reads a saved book; anything broken is dropped rather than trusted. */
export function parseBook(value: unknown): VoiceBook {
	const book = emptyBook();
	if (typeof value !== 'object' || value === null) return book;
	const data = value as { v?: unknown; singers?: unknown };
	if (data.v !== VOICE_BOOK_VERSION || typeof data.singers !== 'object' || data.singers === null) return book;
	for (const [id, raw] of Object.entries(data.singers as Record<string, unknown>)) {
		if (typeof raw !== 'object' || raw === null) continue;
		const e = raw as Record<string, unknown>;
		const voice = parseVoice(e.voice);
		const name = typeof e.name === 'string' ? normalizeName(e.name) : '';
		if (!voice || !name || singerId(name) !== id) continue;
		book.singers[id] = {
			name,
			voice,
			songs: typeof e.songs === 'number' && e.songs >= 0 ? Math.floor(e.songs) : 0,
			rangeCheck: e.rangeCheck === true,
			notForMe: Array.isArray(e.notForMe)
				? e.notForMe.filter((k): k is string => typeof k === 'string' && k.length <= 200).slice(0, MAX_NOT_FOR_ME)
				: []
		};
	}
	return book;
}

export function entryOf(book: VoiceBook, name: string): SingerEntry | null {
	return book.singers[singerId(name)] ?? null;
}

function withEntry(book: VoiceBook, name: string, change: (entry: SingerEntry) => SingerEntry, at: number): VoiceBook {
	const id = singerId(name);
	if (!id) return book;
	const clean = normalizeName(name);
	const before = book.singers[id] ?? { name: clean, voice: emptyVoice(at), songs: 0, rangeCheck: false, notForMe: [] };
	const singers = { ...book.singers, [id]: { ...change(before), name: clean } };
	const ids = Object.keys(singers);
	if (ids.length > MAX_SINGERS) {
		ids.sort((a, b) => singers[a].voice.updatedAt - singers[b].voice.updatedAt);
		for (const old of ids.slice(0, ids.length - MAX_SINGERS)) delete singers[old];
	}
	return { ...book, singers };
}

/** Learns from one scored song. */
export function learn(book: VoiceBook, name: string, performance: Performance): VoiceBook {
	return withEntry(
		book,
		name,
		(e) => ({ ...e, voice: addPerformance(e.voice, performance), songs: e.songs + 1 }),
		performance.at
	);
}

/**
 * Seeds a voice from the range check (lowest and highest held notes, MIDI). It never wipes out
 * real singing: with songs already learned, the check's notes are added to what is there.
 */
export function addRangeCheck(book: VoiceBook, name: string, lowest: number, highest: number, at: number): VoiceBook {
	const lo = Math.min(lowest, highest);
	const hi = Math.max(lowest, highest);
	return withEntry(
		book,
		name,
		(e) => {
			const seed = voiceFromRangeCheck(lo, hi, at);
			if (e.songs === 0) return { ...e, voice: seed, rangeCheck: true };
			const asked = { ...e.voice.asked };
			const hit = { ...e.voice.hit };
			for (const [k, s] of Object.entries(seed.asked)) asked[Number(k)] = (asked[Number(k)] ?? 0) + s;
			for (const [k, s] of Object.entries(seed.hit)) hit[Number(k)] = (hit[Number(k)] ?? 0) + s;
			return { ...e, voice: { ...e.voice, asked, hit, updatedAt: at }, rangeCheck: true };
		},
		at
	);
}

/** Hides a song from someone's suggestions ("Not for me"). */
export function notForMe(book: VoiceBook, name: string, songKey: string, at: number): VoiceBook {
	return withEntry(
		book,
		name,
		(e) => ({ ...e, notForMe: [songKey, ...e.notForMe.filter((k) => k !== songKey)].slice(0, MAX_NOT_FOR_ME) }),
		at
	);
}

/** The host's "Forget": everything about that singer goes. */
export function forget(book: VoiceBook, name: string): VoiceBook {
	const id = singerId(name);
	if (!book.singers[id]) return book;
	const singers = { ...book.singers };
	delete singers[id];
	return { ...book, singers };
}

/**
 * With "This session only", voices last for the session: a singer not heard for `nightGap` ms (the
 * library's night gap) is forgotten. With "Between sessions" nothing is dropped here.
 */
export function forgetOldNights(book: VoiceBook, remember: Remember, now: number, nightGap: number): VoiceBook {
	if (remember === 'always') return book;
	const old = Object.entries(book.singers).filter(([, e]) => now - e.voice.updatedAt >= nightGap);
	if (old.length === 0) return book;
	const singers = { ...book.singers };
	for (const [id] of old) delete singers[id];
	return { ...book, singers };
}

/** A singer's row on the admin Suggestions page. */
export interface SingerVoiceView {
	name: string;
	songs: number;
	rangeCheck: boolean;
	/** Null until there is enough singing to say anything. */
	summary: VoiceSummary | null;
}

export function voiceView(entry: SingerEntry): SingerVoiceView {
	return { name: entry.name, songs: entry.songs, rangeCheck: entry.rangeCheck, summary: summarizeVoice(entry.voice) };
}

/** Everyone, most recently heard first. */
export function voiceViews(book: VoiceBook): SingerVoiceView[] {
	return Object.values(book.singers)
		.sort((a, b) => b.voice.updatedAt - a.voice.updatedAt)
		.map(voiceView);
}
