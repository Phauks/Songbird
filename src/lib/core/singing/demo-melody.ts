/**
 * An invented melody for the invented demo songs (songs.ts DEMO_SONGS), so the notes lane and
 * scoring can be tried before real songs are prepared. It is made up from the song id: phrases of
 * notes on a major scale with a held note at the end of each, and a contour with a little
 * vibrato on held notes. It stands for no real recording. Pure TypeScript.
 */
import type { Melody, MelodyNote } from './melody.ts';

/** A small repeatable random number generator (mulberry32), seeded from the song id. */
function seeded(id: string): () => number {
	let a = 0;
	for (const ch of id) a = (Math.imul(a, 31) + ch.charCodeAt(0)) | 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11, 12, 14];

export function demoMelody(id: string, duration: number): Melody {
	const random = seeded(id);
	const tonic = 57 + Math.floor(random() * 8);
	const notes: MelodyNote[] = [];
	let t = 8 + random() * 4;
	let degree = 2;
	let phrase = 0;
	while (t < duration - 10) {
		// A phrase of 5 to 9 notes, ending on a held note; every fourth phrase is followed by a break.
		const count = 5 + Math.floor(random() * 5);
		for (let i = 0; i < count; i++) {
			degree = Math.max(0, Math.min(MAJOR.length - 1, degree + Math.floor(random() * 5) - 2));
			const last = i === count - 1;
			const length = last ? 1.1 + random() * 0.8 : [0.25, 0.35, 0.5, 0.7][Math.floor(random() * 4)];
			notes.push({ start: round(t), end: round(t + length), midi: tonic + MAJOR[degree], long: length >= 1 });
			t += length + (random() < 0.3 ? 0.1 : 0.02);
		}
		phrase++;
		t += phrase % 4 === 0 ? 10 + random() * 4 : 0.9 + random() * 1.2;
	}
	const hop = 0.01;
	const contour = new Array<number>(Math.ceil(duration / hop)).fill(0);
	for (const n of notes) {
		for (let k = Math.round(n.start / hop); k < Math.round(n.end / hop) && k < contour.length; k++) {
			const since = k * hop - n.start;
			// A short scoop into the note, then vibrato after half a second on held notes.
			const scoop = since < 0.06 ? -40 * (1 - since / 0.06) : 0;
			const vibrato = n.long && since > 0.5 ? 35 * Math.sin(2 * Math.PI * 5.5 * since) : 0;
			contour[k] = Math.round(n.midi * 100 + scoop + vibrato);
		}
	}
	return { version: 1, pitchTag: 'demo', hopSeconds: hop, tuningCents: 0, notes, contour };
}

function round(x: number): number {
	return Math.round(x * 100) / 100;
}
