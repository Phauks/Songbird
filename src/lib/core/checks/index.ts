/**
 * Every device check the room server runs, in the order the screen lists them. To add a check:
 * write its module in this folder (a `DeviceCheck`), add it here, and add words for its id and
 * new fact codes to messages/en.json. Nothing else changes. Checks that need the screen itself
 * (drawing, sound in the page) are in src/lib/ui/device-check/screen-checks.ts.
 */
import type { DeviceCheck } from './device-check.ts';
import { hardwareCheck } from './hardware.ts';
import { beatsCheck, evenVolumeCheck, fullSongVocalRemovalCheck, melodyCheck, vocalRemovalCheck, wordTimingCheck } from './prep-steps.ts';
import { guestsAnywhereCheck, rentedGpuCheck, songDownloadsCheck } from './setup-checks.ts';

export const ALL_CHECKS: readonly DeviceCheck[] = [
	hardwareCheck,
	vocalRemovalCheck,
	wordTimingCheck,
	beatsCheck,
	melodyCheck,
	evenVolumeCheck,
	songDownloadsCheck,
	guestsAnywhereCheck,
	rentedGpuCheck,
	fullSongVocalRemovalCheck
];

/**
 * Checks the Device check screen runs in the page itself, because they test the screen: whether
 * it draws the stage visuals smoothly and plays sound through the page's audio engine. Their
 * results are saved with the rest.
 */
export const SCREEN_CHECK_IDS: readonly string[] = ['stage-visuals', 'key-and-tempo'];
