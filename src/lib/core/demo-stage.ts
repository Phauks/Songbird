/**
 * Invented lyrics and stem loudness for the invented demo songs (songs.ts DEMO_SONGS), so the
 * stage looks and lyric settings can be tried before real songs are prepared. Both follow the
 * invented demo melody (demo-melody.ts), so words land on its notes. They stand for no real
 * recording. Pure TypeScript.
 */
import { demoMelody } from './demo-melody.ts';
import type { StemEnvelopes } from './look.ts';
import type { TimedLyrics, TimedWord } from './ports.ts';

const WORDS = (
	'we were lights on the water calling out harbor names every boat came home tonight ' +
	'and the city hums along under paper skies running through the static glow ' +
	'hold on a little longer sing it like you mean it all the way down'
).split(' ');

export function isDemoSong(id: string): boolean {
	return /^demo-\d+$/.test(id);
}

/** One line per phrase of the demo melody, one word per note. */
export function demoLyrics(id: string, duration: number): TimedLyrics {
	const { notes } = demoMelody(id, duration);
	const lines: TimedLyrics['lines'] = [];
	let words: TimedWord[] = [];
	let pick = id.length;
	notes.forEach((note, i) => {
		words.push({ text: WORDS[pick++ % WORDS.length], start: note.start, end: note.end });
		const next = notes[i + 1];
		if (!next || next.start - note.end > 0.6) {
			lines.push({ words });
			words = [];
		}
	});
	return { lines, source: 'demo' };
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
