/**
 * Audio processing drawn as plumbing (Trevor, 2026-12-05: "can audio processing be a visual
 * guide, that shows where processing occurs, to be turned on and off. so it is more like looking
 * at plumbing?"; approved mockup page "Audio processing as plumbing" on
 * https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro). The song comes in, Remove the vocals splits
 * it into one pipe per part, and each later step taps the pipes it works on, with its own switch.
 *
 * Which parts each step taps is our own reading of the rented GPU's jobs (gpu-jobs.ts and
 * processor/): the backing vocals split, the notes lane and word timing work on the vocals; the
 * visuals measure every part (envelopes.json), beats are found on the sum of the parts
 * (processor/src/beats.rs) and loudness is measured on the sum too, always (`loudness: true`).
 */
import type { PrepSettings } from './prep.ts';

/** The pipes, one per part from Remove the vocals, in the mixer's order. */
export const FLOW_PARTS = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'] as const;
export type FlowPart = (typeof FLOW_PARTS)[number];

export type FlowStepId = 'backing' | 'melody' | 'lyrics' | 'visuals' | 'beats' | 'loudness';

export interface FlowStep {
	id: FlowStepId;
	/** The parts it works on. */
	taps: readonly FlowPart[];
	/** Its switch in PrepSettings, or null for a step that always runs. */
	setting: Exclude<keyof PrepSettings, 'separation'> | null;
	/** It splits the part it taps in two (lead and backing vocals). */
	splits?: boolean;
}

export const FLOW_STEPS: readonly FlowStep[] = [
	{ id: 'backing', taps: ['vocals'], setting: 'backing', splits: true },
	{ id: 'melody', taps: ['vocals'], setting: 'melody' },
	{ id: 'lyrics', taps: ['vocals'], setting: 'lyrics' },
	{ id: 'visuals', taps: FLOW_PARTS, setting: 'visuals' },
	{ id: 'beats', taps: FLOW_PARTS, setting: 'beats' },
	{ id: 'loudness', taps: FLOW_PARTS, setting: null }
];

/**
 * How a step is drawn: on, off (grey and dashed), blocked (its pipes are off because the vocals
 * are not removed), or fixed (always runs, no switch).
 */
export type FlowState = 'on' | 'off' | 'blocked' | 'fixed';

export function flowState(step: FlowStep, settings: PrepSettings): FlowState {
	if (step.setting === null) return 'fixed';
	if (!settings.separation) return 'blocked';
	return settings[step.setting] ? 'on' : 'off';
}

/** Whether the vocals pipe runs as two (lead and backing) below a step. */
export function vocalsSplitAfter(step: FlowStepId, settings: PrepSettings): boolean {
	if (!settings.separation || !settings.backing) return false;
	return FLOW_STEPS.findIndex((item) => item.id === step) >= FLOW_STEPS.findIndex((item) => item.splits);
}
