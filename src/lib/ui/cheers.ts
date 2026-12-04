import type { Reaction } from '#lib/core/room/protocol.ts';
import { m } from '#lib/paraglide/messages.js';

/** Label and colour of each cheer, from the Phone mockup. Labels are message functions (docs/languages.md). */
export const CHEERS: Record<Reaction, { label: () => string; color: string }> = {
	applause: { label: m.cheer_applause, color: '#ffd166' },
	fire: { label: m.cheer_fire, color: '#ff9f43' },
	love: { label: m.cheer_love, color: '#ff6fae' },
	tambourine: { label: m.cheer_tambourine, color: '#49b6ff' },
	party: { label: m.cheer_party, color: '#7bffb0' }
};
