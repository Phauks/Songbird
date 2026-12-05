/**
 * The rented GPU's button in the host screen's top bar (approved mockup, Trevor 2026-12-05,
 * "looks good": https://claude.ai/artifact/HbVnSZWTA4DweBFKJiyGQD#artboard-ChipStates): one state
 * from the room's `GET /api/gpu` status and the songs being prepared, with the credit left when it
 * runs low. Trevor (2026-12-05): "We need to better show on both second screen and primary screen
 * status of GPU."
 */
import { LOW_CREDIT_DOLLARS } from '../checks/ready.ts';
import { leading, START_STAGES } from './rental-log.ts';
import { preparing } from './prep-track.ts';
import type { SongPrep } from './prep.ts';
import type { RentedGpuStatus } from './rented-gpu.ts';
import { WORKER_PROFILE } from './worker-profile.ts';

export type GpuButtonState = 'sign-in' | 'off' | 'starting' | 'switching' | 'working' | 'ready' | 'problem';

export interface GpuButton {
	state: GpuButtonState;
	/** Songs being prepared now. */
	songs: number;
	/** The credit left, in dollars, when it is under the low mark; null otherwise. */
	lowCredit: number | null;
	/** While starting: how far the machine closest to ready is, 0 to 1. */
	startShare: number;
}

/**
 * A start this soon after a machine was let go for failing is a switch to another one (song prep
 * swaps a stalled or silent machine, or the host pressed Switch GPU). Our own choice: a swap
 * starts the next machine within seconds, and a start minutes later is a fresh one.
 */
export const SWITCH_WINDOW_MS = 2 * 60_000;

/** The button's state. `now` is the room's clock. */
export function gpuButton(
	status: Pick<RentedGpuStatus, 'keySaved' | 'account' | 'phase' | 'problem' | 'lastStop' | 'rental'>,
	preps: readonly (SongPrep | undefined)[],
	now: number
): GpuButton {
	const credit = status.account?.balance;
	const lowCredit = credit !== undefined && credit < LOW_CREDIT_DOLLARS ? credit : null;
	const songs = preps.filter(preparing).length;
	const lead = status.rental ? leading(status.rental.machines) : null;
	const startShare = lead ? Math.min(1, Math.max(0, (lead.index - 1 + (lead.percent ?? 0) / 100) / (START_STAGES.length - 1))) : 0;
	const make = (state: GpuButtonState): GpuButton => ({ state, songs, lowCredit, startShare: state === 'starting' || state === 'switching' ? startShare : 0 });

	if (!status.keySaved || status.problem?.code === 'no-key' || status.problem?.code === 'key-refused') return make('sign-in');
	const stop = status.lastStop;
	const justFailed = stop?.reason === 'failed';
	if (status.phase === 'starting') {
		const since = status.rental?.since ?? now;
		return make(justFailed && since - stop!.at < SWITCH_WINDOW_MS ? 'switching' : 'starting');
	}
	if (status.phase === 'ready') return make(songs > 0 ? 'working' : 'ready');
	if (status.phase === 'failed') return make('problem');
	// A machine just let go for failing, before the next one starts.
	if (status.problem?.code === 'unreachable' && justFailed && now - stop!.at < SWITCH_WINDOW_MS) return make('switching');
	if (status.problem) return make('problem');
	return make('off');
}

/** How many times faster than an RTX 3060 a card separates a song (worker/profile.json); null when not measured. */
export function speedVs3060(gpu: string | undefined): number | null {
	if (!gpu) return null;
	return WORKER_PROFILE.cards.find((card) => card.name === gpu)?.speedVs3060 ?? null;
}
