// The output wave's look on this device: a row for each part or every part together
// (src/lib/core/sound/output-wave.ts). Kept in this browser's storage, so the device remembers it
// for every room.
import { parseWaveLook, WAVE_LOOK_DEFAULT, type WaveLook } from '#lib/core/sound/output-wave.ts';

const KEY = 'songbird.waveLook';

class WaveLookChoice {
	current = $state<WaveLook>(WAVE_LOOK_DEFAULT);

	/** Reads the look saved on this device. */
	load() {
		try {
			this.current = parseWaveLook(localStorage.getItem(KEY));
		} catch {
			// Storage blocked: the default look.
		}
	}

	set(next: WaveLook) {
		this.current = next;
		try {
			localStorage.setItem(KEY, next);
		} catch {
			// Kept for this visit only.
		}
	}
}

export const waveLook = new WaveLookChoice();
