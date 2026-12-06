/**
 * The master volume (Trevor picked "B: slider under the Mix title", 2026-12-05, mockup page
 * "Master volume" on https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): one level for everything
 * the speakers play. The Soundstage multiplies every part by it (stem-player.ts) and the host
 * screen that plays the mics multiplies every mic by it (mic-fx.ts monitorPlan).
 */
import type { MixSettings } from '../room/queue.ts';
import { levelGain } from './levels.ts';

/** The master volume's channel id, for muting it (MixSettings.master). */
export const MASTER = 'master';

/**
 * The master volume as a gain, 0 to 1.5, that every part is multiplied by: its slider (100 is 1),
 * or 0 while muted. A room saved before it existed plays at 1.
 */
export function masterShare(mix: Partial<Pick<MixSettings, 'master' | 'muted'>>): number {
	if (mix.muted?.includes(MASTER)) return 0;
	return levelGain(mix.master ?? 100);
}

/**
 * The master volume's gain for the mics through the speakers: as for the song, but never above 1,
 * so lifting Master past 100 cannot push the mics into feedback (our own rule, 2026-12-06).
 */
export function micMasterShare(mix: Partial<Pick<MixSettings, 'master' | 'muted'>>): number {
	return Math.min(1, masterShare(mix));
}
