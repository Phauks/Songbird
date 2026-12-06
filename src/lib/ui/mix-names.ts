// Names of the song's parts on the mixer, in the host's language.
import { STEMS, type SongLevel } from '#lib/core/sound/mixer.ts';
import { m } from '#lib/paraglide/messages.js';

/** Every song is prepared with backing vocals split out, so vocals are "Lead vocals". */
const SPLIT = STEMS.includes('backing');

const NAMES: Record<SongLevel, () => string> = {
	vocals: () => (SPLIT ? m.admin_mix_lead() : m.admin_mix_vocals()),
	backing: m.admin_mix_backing,
	drums: m.admin_mix_drums,
	bass: m.admin_mix_bass,
	guitar: m.admin_mix_guitar,
	piano: m.admin_mix_piano,
	other: m.admin_mix_other
};

/** One-word names for narrow screens, so a name never breaks inside a word (Trevor, 2026-12-05). */
const SHORT: Record<SongLevel, () => string> = {
	vocals: () => (SPLIT ? m.admin_mix_lead_short() : m.admin_mix_vocals()),
	backing: m.admin_mix_backing_short,
	drums: m.admin_mix_drums,
	bass: m.admin_mix_bass,
	guitar: m.admin_mix_guitar,
	piano: m.admin_mix_piano,
	other: m.admin_mix_other_short
};

/** The part's full name, such as "Lead vocals". */
export function partName(key: SongLevel): string {
	return NAMES[key]();
}

/** The part's one-word name, such as "Lead". */
export function partShortName(key: SongLevel): string {
	return SHORT[key]();
}
