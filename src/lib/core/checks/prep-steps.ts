/**
 * Song prep timing checks: each times one step on the built-in test clip (test-clip.ts) through
 * the device probe, scales it to a 4-minute song and says whether prep keeps up with the queue.
 */
import type { ProbeStep } from '../ports.ts';
import { scaleToSong, timingVerdict, TYPICAL_SONG_SECONDS, type CheckCost, type DeviceCheck } from './device-check.ts';

/**
 * One check per prep step. Ids are what the screen and saved results use. A `long` check times
 * one clip as long as a whole song, so its time is measured rather than scaled.
 */
export function prepStepCheck(id: string, step: ProbeStep, cost: CheckCost = 'quick'): DeviceCheck {
	return {
		id,
		area: cost === 'long' ? 'speed-test' : 'song-prep',
		cost,
		runsOn: ['desktop', 'box', 'android', 'ios'],
		async run({ probe, signal }) {
			const state = await probe.stepState(step);
			if (state !== 'ready') return { verdict: state, facts: [] };
			const timing = await probe.timeStep(step, signal, cost === 'long' ? TYPICAL_SONG_SECONDS : undefined);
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
/** The speed test: vocal removal on a whole song's length, start-up included (about 5 min on a 4-core laptop). */
export const fullSongVocalRemovalCheck = prepStepCheck('vocal-removal-full-song', 'separation', 'long');
