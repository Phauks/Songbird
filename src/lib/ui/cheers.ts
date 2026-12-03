import type { Reaction } from '#lib/core/protocol.ts';

/** Label and colour of each cheer, from the Phone mockup. */
export const CHEERS: Record<Reaction, { label: string; color: string }> = {
	applause: { label: 'Applause', color: '#ffd166' },
	fire: { label: 'Fire', color: '#ff9f43' },
	love: { label: 'Love', color: '#ff6fae' },
	tambourine: { label: 'Tambourine', color: '#49b6ff' },
	party: { label: 'Party', color: '#7bffb0' }
};
