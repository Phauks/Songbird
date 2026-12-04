/**
 * The host's own mixer presets, kept in this browser (approved mixer mockup, 2026-12-04): song
 * presets with the four song levels, and mic presets with one mic's level and effects. The
 * rules (names, limits, what matches) are in src/lib/core/sound/mixer.ts.
 */
import {
	parseSavedMicPresets,
	parseSavedSongPresets,
	withSavedPreset,
	withoutPreset,
	type SavedMicPreset,
	type SavedSongPreset
} from '#lib/core/sound/mixer.ts';

const SONG_KEY = 'songbird:mix-presets:song';
const MIC_KEY = 'songbird:mix-presets:mic';

function read(key: string): unknown {
	try {
		const text = localStorage.getItem(key);
		return text ? JSON.parse(text) : null;
	} catch {
		return null;
	}
}

function write(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// Without storage the preset still works until the page closes.
	}
}

class MixPresets {
	song = $state<SavedSongPreset[]>(parseSavedSongPresets(read(SONG_KEY)));
	mic = $state<SavedMicPreset[]>(parseSavedMicPresets(read(MIC_KEY)));

	/** Saves a song preset; false when the name is empty. */
	saveSong(preset: SavedSongPreset): boolean {
		const next = withSavedPreset(this.song, preset);
		if (!next) return false;
		this.song = next;
		write(SONG_KEY, next);
		return true;
	}

	deleteSong(name: string) {
		this.song = withoutPreset(this.song, name);
		write(SONG_KEY, this.song);
	}

	saveMic(preset: SavedMicPreset): boolean {
		const next = withSavedPreset(this.mic, preset);
		if (!next) return false;
		this.mic = next;
		write(MIC_KEY, next);
		return true;
	}

	deleteMic(name: string) {
		this.mic = withoutPreset(this.mic, name);
		write(MIC_KEY, this.mic);
	}
}

export const mixPresets = new MixPresets();
