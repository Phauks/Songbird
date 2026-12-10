/**
 * Suggestion settings and the socket messages for suggestions, kept apart from the room's own
 * messages like the library's (library.ts). The room server parses these first.
 *
 * Settings follow the approved Admin Suggestions mockup (2026-12-03): each list can be turned off,
 * the range check is optional, the largest key change is the host's choice, voices last tonight
 * or between nights, and each outside source can be turned off. Pure TypeScript.
 */
import { MAX_NAME_LENGTH } from '../room/queue.ts';
import type { Role } from '../room/protocol.ts';
import { RANGE_RULES } from './range-check.ts';
import type { Shelves } from './rank.ts';
import type { Remember, SingerVoiceView } from './voices.ts';
import type { Song } from '../songs/songs.ts';

export const KEY_SHIFTS = [0, 2, 4, 6] as const;
export type KeyShiftLimit = (typeof KEY_SHIFTS)[number];

export interface SuggestSettings {
	/** "You'd sing these well", from scored singing. */
	fits: boolean;
	/** "You might like", from favorites, history and similar artists. */
	taste: boolean;
	/** Offer new singers the 20-second range check. */
	rangeCheck: boolean;
	/**
	 * Largest key change a suggestion may offer, semitones. Never more than the room's Key and
	 * tempo settings allow (none while key change is off there).
	 */
	maxKeyShift: KeyShiftLimit;
	remember: Remember;
	/** Outside sources (docs/suggestions.md). Only song and artist names are sent. */
	listenbrainz: boolean;
	wikidata: boolean;
	/** Get suggested songs ready while the computer is idle, so their range becomes known. */
	prepareAhead: boolean;
}

export const DEFAULT_SUGGEST_SETTINGS: SuggestSettings = {
	fits: true,
	taste: true,
	rangeCheck: true,
	maxKeyShift: 4,
	remember: 'always',
	listenbrainz: true,
	wikidata: true,
	prepareAhead: false
};

const SWITCHES = ['fits', 'taste', 'rangeCheck', 'listenbrainz', 'wikidata', 'prepareAhead'] as const;

/** A partial change from the admin page; null when anything in it is wrong. */
export function parseSuggestSettings(value: unknown): Partial<SuggestSettings> | null {
	if (typeof value !== 'object' || value === null) return null;
	const input = value as Record<string, unknown>;
	const out: Partial<SuggestSettings> = {};
	for (const [key, v] of Object.entries(input)) {
		if ((SWITCHES as readonly string[]).includes(key)) {
			if (typeof v !== 'boolean') return null;
			out[key as (typeof SWITCHES)[number]] = v;
		} else if (key === 'maxKeyShift') {
			if (!KEY_SHIFTS.includes(v as KeyShiftLimit)) return null;
			out.maxKeyShift = v as KeyShiftLimit;
		} else if (key === 'remember') {
			if (v !== 'night' && v !== 'always') return null;
			out.remember = v;
		} else return null;
	}
	return out;
}

/** Saved settings, with anything missing or broken back to the default. */
export function loadSuggestSettings(value: unknown): SuggestSettings {
	const settings = { ...DEFAULT_SUGGEST_SETTINGS };
	if (typeof value !== 'object' || value === null) return settings;
	for (const [key, v] of Object.entries(value)) {
		const one = parseSuggestSettings({ [key]: v });
		if (one) Object.assign(settings, one);
	}
	return settings;
}

export type SuggestMode = 'me' | 'duet' | 'room';

/**
 * Songs per list. `base` is what a phone's For you shows. A longer list is asked for `step` more
 * at a time, as its end comes into view (Trevor, 2026-12-09: room suggestions stopped at 15 and
 * should load more at the bottom). `most` is the longest list one ask may name: the room sends the
 * whole list each time it changes, and the popular songs it draws on end at 1,000 (ListenBrainz
 * sitewide statistics answered nothing past offset 1,000, our own check on 2026-12-10).
 */
export const SUGGEST_COUNTS = { base: 8, step: 30, most: 500 } as const;

/** The count a screen asked for, as the room will use it. */
export function suggestCount(asked: unknown): number {
	return typeof asked === 'number' && Number.isInteger(asked) && asked > 0 ? Math.min(asked, SUGGEST_COUNTS.most) : SUGGEST_COUNTS.base;
}

export type SuggestMessage =
	/**
	 * A phone asks for its lists. A duet names the partner. The host screen's Discover asks too
	 * (approved Discover mockup, Trevor 2026-12-05): `room` for everyone, or `me` for the singer
	 * it names, since the host has no name of its own. `count` asks for that many songs per list
	 * instead of a phone's `SUGGEST_COUNTS.base` (Trevor, 2026-12-05: "it only showed 8").
	 */
	| { type: 'suggest'; mode: SuggestMode; partner?: string; singer?: string; count?: number }
	/** The range check's lowest and highest held notes (MIDI). */
	| { type: 'rangeCheck'; lowest: number; highest: number }
	| { type: 'notForMe'; key: string }
	| { type: 'suggestSettings'; settings: Partial<SuggestSettings> }
	| { type: 'forgetVoice'; name: string }
	/** Get one suggested song ready now. */
	| { type: 'prepareSuggested'; song: Song }
	/** The admin page asks for its Suggestions view. */
	| { type: 'suggestAdmin' };

export const SUGGEST_ALLOWED: Record<Role, readonly SuggestMessage['type'][]> = {
	stage: [],
	admin: ['suggest', 'suggestSettings', 'forgetVoice', 'prepareSuggested', 'suggestAdmin'],
	guest: ['suggest', 'rangeCheck', 'notForMe']
};

const MODES: readonly SuggestMode[] = ['me', 'duet', 'room'];

/** Parses a suggestion message; anything else (including room messages) gives null. */
export function parseSuggestMessage(text: string, parseSong: (value: unknown) => Song | null): SuggestMessage | null {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return null;
	}
	if (typeof data !== 'object' || data === null) return null;
	const m = data as Record<string, unknown>;
	const isText = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
	const isNote = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v >= RANGE_RULES.lowest && v <= RANGE_RULES.highest;
	switch (m.type) {
		case 'suggest': {
			if (!MODES.includes(m.mode as SuggestMode)) return null;
			const count = m.count === undefined ? {} : { count: suggestCount(m.count) };
			if (m.mode === 'duet') return isText(m.partner, MAX_NAME_LENGTH * 2) ? { type: 'suggest', mode: 'duet', partner: m.partner as string, ...count } : null;
			if (m.mode === 'me' && isText(m.singer, MAX_NAME_LENGTH * 2)) return { type: 'suggest', mode: 'me', singer: m.singer as string, ...count };
			return { type: 'suggest', mode: m.mode as SuggestMode, ...count };
		}
		case 'rangeCheck':
			return isNote(m.lowest) && isNote(m.highest) && (m.lowest as number) <= (m.highest as number)
				? { type: 'rangeCheck', lowest: m.lowest as number, highest: m.highest as number }
				: null;
		case 'notForMe':
			return isText(m.key, 200) ? { type: 'notForMe', key: m.key as string } : null;
		case 'suggestSettings': {
			const settings = parseSuggestSettings(m.settings);
			return settings ? { type: 'suggestSettings', settings } : null;
		}
		case 'forgetVoice':
			return isText(m.name, MAX_NAME_LENGTH * 2) ? { type: 'forgetVoice', name: m.name as string } : null;
		case 'prepareSuggested': {
			const song = parseSong(m.song);
			return song ? { type: 'prepareSuggested', song } : null;
		}
		case 'suggestAdmin':
			return { type: 'suggestAdmin' };
		default:
			return null;
	}
}

/** What a phone gets back for one request. */
export interface SuggestionsView {
	mode: SuggestMode;
	/** Who the lists are for, as the room knows them. */
	singer: string;
	partner?: string;
	/** People to pick a duet partner from: tonight's singers. */
	partners: string[];
	/** Songs learned from and whether a range check seeded the voice; null when nothing yet. */
	voice: SingerVoiceView | null;
	partnerVoice?: SingerVoiceView | null;
	/** Artists behind "You might like", for its subtitle (folded names never shown). */
	likeArtists: string[];
	/** The phone-facing parts of the settings. */
	fits: boolean;
	taste: boolean;
	rangeCheck: boolean;
	shelves: Shelves;
	/** Songs per list this answer was made for (`SUGGEST_COUNTS`). */
	count: number;
	/** A list was cut at `count`: asking for a larger count gives more songs. */
	more: boolean;
	/** Songs for a list are still being looked up outside, so it may grow without another ask. */
	finding: boolean;
}

/** A song on the admin page's Prepare ahead list. */
export interface PrepareView {
	song: Song;
	/** Who it was suggested to, or why. */
	why: { kind: 'suggested'; to: string[] } | { kind: 'popular' } | { kind: 'similar'; artist: string };
}

export interface SuggestAdminView {
	settings: SuggestSettings;
	singers: SingerVoiceView[];
	prepare: PrepareView[];
}
