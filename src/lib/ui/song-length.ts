/** Song length choices, in the words the approved trim mockup uses (src/lib/core/playback/trim.ts). */
import { LENGTH_CAPS, type SongLength } from '#lib/core/playback/trim.ts';
import { formatDuration } from '#lib/client/room.svelte.ts';
import { m } from '#lib/paraglide/messages.js';

export const LENGTHS: [() => string, SongLength][] = [
	[m.admin_length_full, 'full'],
	[m.admin_length_shorter, 'shorter'],
	...LENGTH_CAPS.map((cap): [() => string, SongLength] => [() => m.admin_length_up_to({ time: formatDuration(cap) }), cap])
];

/** A length as a select option's value. */
export const lengthKey = (length: SongLength) => String(length);

/** A select option's value back as a length. */
export const lengthFrom = (key: string): SongLength => (key === 'full' || key === 'shorter' ? key : Number(key));
