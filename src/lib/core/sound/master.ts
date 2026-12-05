/**
 * The master volume (Trevor picked "B: slider under the Mix title", 2026-12-05, mockup page
 * "Master volume" on https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): one level for everything
 * the speakers play. The Soundstage multiplies every part by it (stem-player.ts) and the host
 * screen that plays the mics multiplies every mic by it (mic-fx.ts monitorPlan).
 */
import type { MixSettings } from '../room/queue.ts';

/** The master volume's channel id, for muting it (MixSettings.master). */
export const MASTER = 'master';

/**
 * The master volume as a share, 0 to 1, that every part and every mic through the speakers is
 * multiplied by: its slider, or 0 while muted. A room saved before it existed plays at full.
 */
export function masterShare(mix: Partial<Pick<MixSettings, 'master' | 'muted'>>): number {
	if (mix.muted?.includes(MASTER)) return 0;
	return Math.max(0, Math.min(100, mix.master ?? 100)) / 100;
}
