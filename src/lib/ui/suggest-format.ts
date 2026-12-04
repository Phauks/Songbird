/**
 * Words for suggestions (approved For you mockups, 2026-12-03): badges, the reason line and the
 * singer's range. The core sends numbers and codes; the words are here, from messages/en.json.
 */
import type { SuggestedSong, SuggestionReason } from '#lib/core/suggest/rank.ts';
import type { SingerVoiceView } from '#lib/core/suggest/voices.ts';
import { noteName } from '#lib/core/suggest/range-check.ts';
import { m } from '#lib/paraglide/messages.js';

export type BadgeTone = 'fits' | 'key' | 'stretch' | 'unknown';

/** A key change as people say it: "+1", "-2". */
export function keysText(shift: number): string {
	return `${shift > 0 ? '+' : shift < 0 ? '−' : ''}${Math.abs(shift)}`;
}

export function badgeOf(s: SuggestedSong, duet: boolean): { text: string; tone: BadgeTone } | null {
	const fit = s.fit;
	if (s.reason.kind === 'room') return { text: m.suggest_room_fits({ fits: s.reason.fits, of: s.reason.of }), tone: 'fits' };
	if (!fit) return s.range ? null : { text: m.suggest_unknown(), tone: 'unknown' };
	const keys = { keys: keysText(fit.keyShift), count: Math.abs(fit.keyShift) };
	if (fit.label === 'out-of-reach') return { text: duet ? m.suggest_hard_duet() : m.suggest_hard(), tone: 'stretch' };
	if (fit.label === 'stretch') return { text: duet ? m.suggest_stretch_duet() : m.suggest_stretch(), tone: 'stretch' };
	if (duet) return fit.keyShift ? { text: m.suggest_fits_both_key(keys), tone: 'key' } : { text: m.suggest_fits_both(), tone: 'fits' };
	if (fit.source !== 'melody') return { text: m.suggest_fits_guess(), tone: 'key' };
	if (fit.keyShift) return { text: m.suggest_fits_key(keys), tone: 'key' };
	if (fit.octaves[0] === -1) return { text: m.suggest_fits_octave_down(), tone: 'key' };
	if (fit.octaves[0] === 1) return { text: m.suggest_fits_octave_up(), tone: 'key' };
	return { text: m.suggest_fits(), tone: 'fits' };
}

/** The second line of a row: the artist, or why it is suggested. */
export function whyOf(reason: SuggestionReason, artist: string): string {
	switch (reason.kind) {
		case 'fit':
			return artist;
		case 'best':
			return m.suggest_why_best({ artist, score: reason.score });
		case 'sung':
			return m.suggest_why_sung({ artist });
		case 'favorite':
			return m.suggest_why_favorite({ artist });
		case 'artist':
			return m.suggest_why_artist({ artist: reason.artist });
		case 'similar':
			return m.suggest_why_similar({ artist: reason.artist });
		case 'tonight':
			return m.suggest_why_tonight({ count: reason.count });
		case 'popular':
			return m.suggest_why_popular();
		case 'room':
			return artist;
	}
}

/** "A3 to D5 comfortable · up to E5 · from 5 songs", for the admin page. */
export function voiceLine(v: SingerVoiceView): string {
	const s = v.summary;
	if (!s || (v.songs === 0 && !v.rangeCheck)) return m.admin_suggest_voice_none();
	const parts = { low: noteName(s.comfort.low), high: noteName(s.comfort.high), top: noteName(s.ceiling), count: v.songs };
	if (v.songs && v.rangeCheck) return m.admin_suggest_voice_range_both(parts);
	if (v.songs) return m.admin_suggest_voice_range_songs(parts);
	return m.admin_suggest_voice_range_check(parts);
}

export { noteName };
