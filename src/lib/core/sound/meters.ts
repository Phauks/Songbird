/**
 * Which song parts the mixer shows as playing (Trevor picked "A: meter beside each fader",
 * 2026-12-05, mockup page "Which parts are playing" on
 * https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro). A part the song on stage has no stem for
 * gets an empty fader, and each part's meter reads its loudness from envelopes.json, which the
 * rented GPU measures 30 times a second when a song is prepared (processor/src/envelope.rs), at
 * the song's playing time. So the meters cost no traffic through the relay.
 */
import type { MixSettings } from '../room/queue.ts';
import type { RawEnvelopes } from '../stage/look.ts';
import { STEMS, isMuted, type SongLevel } from './mixer.ts';
import { masterShare } from './master.ts';
import { MAX_LEVEL } from './levels.ts';

/**
 * The parts the song has, from its stem names (SongPrep.audio.stems), or null while that is not
 * known yet: then no fader is shown as missing.
 */
export function songParts(stems: Readonly<Record<string, string>> | null | undefined): ReadonlySet<SongLevel> | null {
	if (!stems) return null;
	const names = Object.keys(stems);
	if (names.length === 0) return null;
	return new Set(STEMS.filter((part) => names.includes(part)));
}

/** The parts the mixer has a fader for that the song does not have, in mixer order. */
export function missingParts(shown: readonly SongLevel[], parts: ReadonlySet<SongLevel> | null): SongLevel[] {
	return parts ? shown.filter((part) => !parts.has(part)) : [];
}

/** One envelope's value (0 to 1) at song time `t` seconds, read between frames; 0 outside it. */
export function envelopeAt(values: readonly number[], fps: number, t: number): number {
	const position = t * fps;
	const i = Math.floor(position);
	if (!(i >= 0) || i >= values.length) return 0;
	const a = values[i];
	const b = values[Math.min(i + 1, values.length - 1)];
	return (a + (b - a) * (position - i)) / 255;
}

/**
 * Each part's meter, 0 to MAX_LEVEL (on the fader's own scale), after its fader: a muted part reads 0, a part at half level reads
 * half its sound. Parts without an envelope are left out, so they show no meter. Nothing reads
 * while the song is not playing.
 */
export function meterLevels(
	envelopes: RawEnvelopes | null,
	t: number,
	mix: Pick<MixSettings, SongLevel | 'muted'>,
	playing: boolean
): Partial<Record<SongLevel, number>> {
	const levels: Partial<Record<SongLevel, number>> = {};
	if (!envelopes) return levels;
	for (const part of STEMS) {
		const values = envelopes.stems[part];
		if (!values?.length) continue;
		const heard = isMuted(mix, part) ? 0 : mix[part];
		levels[part] = playing ? Math.round(envelopeAt(values, envelopes.fps, t) * heard) : 0;
	}
	return levels;
}

/**
 * Master's meter, 0 to MAX_LEVEL like the parts' (Trevor, 2026-12-07: "master audio has no line next
 * to it to show the volume like the others"): the loudest part's meter, after Master's own fader,
 * so muted Master reads 0. Null when no part has a meter, so Master shows none either. The loudest
 * part rather than a sum, as envelopes.json holds each part's loudness on a dB scale, which does not
 * add up (our own reading of processor/src/envelope.rs).
 */
export function masterMeter(levels: Partial<Record<SongLevel, number>>, mix: Pick<MixSettings, 'master' | 'muted'>): number | null {
	const values = Object.values(levels);
	if (!values.length) return null;
	return Math.min(MAX_LEVEL, Math.round(Math.max(...values) * masterShare(mix)));
}
