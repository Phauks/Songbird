/**
 * Invented lyrics and stem loudness for the invented demo songs (songs.ts DEMO_SONGS), so the
 * stage looks and lyric settings can be tried before real songs are prepared. Both follow the
 * invented demo melody (demo-melody.ts), so words land on its notes. One song is in invented
 * Japanese, with romaji, to try romanization. They stand for no real recording. Pure TypeScript.
 */
import { demoMelody } from '../singing/demo-melody.ts';
import type { RomanLine, StemEnvelopes } from './look.ts';
import type { TimedLyrics, TimedWord } from '../ports.ts';

const WORDS = (
	'we were lights on the water calling out harbor names every boat came home tonight ' +
	'and the city hums along under paper skies running through the static glow ' +
	'hold on a little longer sing it like you mean it all the way down'
).split(' ');

/**
 * One demo song is sung in invented Japanese, so romanization can be tried: each word with the
 * romaji the processor would write for it (processor/src/roman.rs).
 */
const JAPANESE_DEMO = 'demo-05';
/**
 * One demo song is a duet, so singer names on every line can be tried without a prepared song: its
 * lines take turns two at a time between two invented singers, then every third pair is sung
 * together, as Unison marks a real duet (lyrics/src/unison.rs).
 */
const DUET_DEMO = 'demo-11';
const DUET_SINGERS: string[][] = [['Ivy'], ['Theo'], ['Ivy', 'Theo']];

const JAPANESE_WORDS: [string, string][] = [
	['夜の', 'yoru no'],
	['港で', 'minato de'],
	['名前を', 'namae o'],
	['呼んで', 'yon de'],
	['光が', 'hikari ga'],
	['揺れる', 'yureru'],
	['空に', 'sora ni'],
	['歌う', 'utau'],
	['君と', 'kimi to'],
	['いつまでも', 'itsumademo']
];

export function isDemoSong(id: string): boolean {
	return /^demo-\d+$/.test(id);
}

/** One line per phrase of the demo melody, one word per note. */
export function demoLyrics(id: string, duration: number): TimedLyrics {
	const { notes } = demoMelody(id, duration);
	const lines: TimedLyrics['lines'] = [];
	let words: TimedWord[] = [];
	let pick = id.length;
	const japanese = id === JAPANESE_DEMO;
	notes.forEach((note, i) => {
		const text = japanese ? JAPANESE_WORDS[pick++ % JAPANESE_WORDS.length][0] : WORDS[pick++ % WORDS.length];
		words.push({ text, start: note.start, end: note.end });
		const next = notes[i + 1];
		if (!next || next.start - note.end > 0.6) {
			lines.push({ words });
			words = [];
		}
	});
	if (id === DUET_DEMO) lines.forEach((line, i) => (line.singers = DUET_SINGERS[Math.floor(i / 2) % DUET_SINGERS.length]));
	return { lines, source: 'demo' };
}

/** The demo songs' `roman.json` lines: romaji for the Japanese demo, nothing for the rest. */
export function demoRoman(id: string, duration: number): (RomanLine | null)[] {
	const reading = new Map(JAPANESE_WORDS);
	return demoLyrics(id, duration).lines.map((line) => {
		const words = line.words.map((word) => reading.get(word.text));
		if (!words.every((w) => w !== undefined)) return null;
		return { line: line.words.map((w) => w.text).join(' '), words: words as string[] };
	});
}

/**
 * Loudness per stem at 30 values a second: vocals from the melody's notes, drums from a beat at
 * 120 beats a minute, bass on every other beat, and the rest of the band as a slow swell.
 */
export function demoEnvelopes(id: string, duration: number): StemEnvelopes {
	const fps = 30;
	const count = Math.ceil(duration * fps);
	const { notes } = demoMelody(id, duration);
	const vocals = new Array<number>(count).fill(0);
	for (const note of notes)
		for (let k = Math.floor(note.start * fps); k < Math.ceil(note.end * fps) && k < count; k++) vocals[k] = 180;
	const drums: number[] = [];
	const bass: number[] = [];
	const other: number[] = [];
	for (let k = 0; k < count; k++) {
		const t = k / fps;
		const beat = (t * 2) % 1;
		drums.push(Math.round(220 * Math.exp(-beat * 8)));
		bass.push(Math.round(200 * Math.exp(-((t % 1) * 4))));
		other.push(Math.round(110 + 60 * Math.sin((2 * Math.PI * t) / 16)));
	}
	return { version: 1, fps, stems: { vocals, drums, bass, other } };
}
