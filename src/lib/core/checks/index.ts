/**
 * Every device check, in the order the screen lists them. To add a check: write its module in
 * this folder (a `DeviceCheck`), add it here, and add words for its new fact codes to
 * messages/en.json. Nothing else changes.
 */
import type { DeviceCheck } from './device-check.ts';
import { hardwareCheck } from './hardware.ts';
import { beatsCheck, evenVolumeCheck, melodyCheck, vocalRemovalCheck, wordTimingCheck } from './prep-steps.ts';

export const ALL_CHECKS: readonly DeviceCheck[] = [hardwareCheck, vocalRemovalCheck, wordTimingCheck, beatsCheck, melodyCheck, evenVolumeCheck];
