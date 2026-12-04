/**
 * Song prep timing checks: each times one step on the built-in test clip through the device
 * probe, scales it to a 4-minute song and says whether prep keeps up with the queue.
 */
import type { ProbeStep } from '../ports.ts';
import { scaleToSong, timingVerdict, type DeviceCheck } from './device-check.ts';

/** One check per prep step. Ids are what the screen and saved results use. */
export function prepStepCheck(id: string, step: ProbeStep): DeviceCheck {
	return {
		id,
		area: 'song-prep',
		cost: 'quick',
		runsOn: ['desktop', 'box', 'android', 'ios'],
		async run({ probe, signal }) {
			if (!probe.canTime(step)) return { verdict: 'not-here', facts: [] };
			const timing = await probe.timeStep(step, signal);
			const secondsPerSong = scaleToSong(timing);
			const facts = [
				{ code: 'per-song', value: Math.round(secondsPerSong), unit: 's' as const },
				{ code: 'start-up', value: Math.round(timing.startSeconds * 10) / 10, unit: 's' as const }
			];
			return {
				verdict: timingVerdict(secondsPerSong),
				facts: timing.engine ? [...facts, { code: 'engine', value: timing.engine }] : facts,
				secondsPerSong
			};
		}
	};
}

export const vocalRemovalCheck = prepStepCheck('vocal-removal', 'separation');
export const wordTimingCheck = prepStepCheck('word-timing', 'alignment');
export const beatsCheck = prepStepCheck('beats-and-bars', 'beats');
export const melodyCheck = prepStepCheck('melody', 'melody');
export const evenVolumeCheck = prepStepCheck('even-volume', 'loudness');
