import { describe, expect, it } from 'vitest';
import { emptyRoom, upgradeRoom } from './queue.ts';
import { ALLOWED, parseClientMessage } from './protocol.ts';
import { applyMessage } from './room.ts';
import {
	DEFAULT_SOUND,
	LOUDNESS_TAG,
	MAX_BOOST_DB,
	dbToGain,
	parseLoudness,
	parseSoundSettings,
	songLevel,
	songLevelText,
	upgradeSound,
	type Loudness,
	type SoundSettings
} from './sound.ts';

const song = (integratedLufs: number | null, truePeakDbtp: number | null): Loudness => ({
	loudnessTag: LOUDNESS_TAG,
	integratedLufs,
	truePeakDbtp,
	loudnessRangeLu: 6,
	seconds: 200
});
const settings = (change: Partial<SoundSettings> = {}): SoundSettings => ({ ...DEFAULT_SOUND, ...change });

describe('songLevel', () => {
	it('turns a loud master down to the target', () => {
		const level = songLevel(song(-9, 0.5), settings());
		expect(level.gainDb).toBe(-9);
		expect(level.gain).toBeCloseTo(0.3548, 4);
		expect(level).toMatchObject({ limiter: false, reason: 'target' });
	});

	it('turns a quiet song up when its peaks allow', () => {
		expect(songLevel(song(-24, -10), settings())).toMatchObject({ gainDb: 6, reason: 'target', limiter: false });
	});

	it('clip-safe stops at the peak ceiling', () => {
		// -24 LUFS needs +6 dB, but a -4 dBTP peak only leaves 3 dB below -1 dBTP.
		expect(songLevel(song(-24, -4), settings())).toMatchObject({ gainDb: 3, reason: 'peaks', limiter: false });
	});

	it('clip-safe also turns down a song whose peaks are already over the ceiling', () => {
		// At the target already, but peaking at +0.5 dBTP: brought down to -1 dBTP.
		expect(songLevel(song(-18, 0.5), settings())).toMatchObject({ gainDb: -1.5, reason: 'peaks' });
	});

	it('limiter mode reaches the target and asks for the limiter', () => {
		expect(songLevel(song(-24, -4), settings({ quietSongs: 'limiter' }))).toMatchObject({
			gainDb: 6,
			reason: 'target',
			limiter: true
		});
		expect(songLevel(song(-24, -10), settings({ quietSongs: 'limiter' })).limiter).toBe(false);
	});

	it('never boosts more than the maximum', () => {
		expect(songLevel(song(-45, -30), settings())).toMatchObject({ gainDb: MAX_BOOST_DB, reason: 'max-boost' });
	});

	it('follows the chosen target', () => {
		expect(songLevel(song(-10, -0.5), settings({ target: -14 })).gainDb).toBe(-4);
		expect(songLevel(song(-10, -0.5), settings({ target: -20 })).gainDb).toBe(-10);
	});

	it('leaves songs alone when off, unmeasured or silent', () => {
		expect(songLevel(song(-9, 0), settings({ evenVolume: false }))).toEqual({ gainDb: 0, gain: 1, limiter: false, reason: 'off' });
		expect(songLevel(null, settings()).reason).toBe('unmeasured');
		expect(songLevel(song(null, null), settings()).reason).toBe('silent');
	});

	it('works without a peak reading', () => {
		expect(songLevel(song(-20, null), settings())).toMatchObject({ gainDb: 2, reason: 'target' });
	});
});

describe('songLevelText', () => {
	it('says what happened to the song', () => {
		const loud = song(-10.4, 0);
		expect(songLevelText(loud, songLevel(loud, settings()))).toBe('Measured -10.4 LUFS · turned down 7.6 dB');
		const quiet = song(-24, -4);
		expect(songLevelText(quiet, songLevel(quiet, settings()))).toBe(
			'Measured -24.0 LUFS · turned up 3.0 dB, as far as its peaks allow'
		);
		expect(songLevelText(quiet, songLevel(quiet, settings({ quietSongs: 'limiter' })))).toBe(
			'Measured -24.0 LUFS · turned up 6.0 dB, limiter on'
		);
		expect(songLevelText(null, songLevel(null, settings()))).toBe('Not measured yet: playing at its own level.');
		expect(songLevelText(loud, songLevel(loud, settings({ evenVolume: false })))).toMatch(/off/);
	});

	it('uses no em dash or pipe', () => {
		const text = songLevelText(song(-30, -20), songLevel(song(-30, -20), settings()));
		expect(text).not.toMatch(/[—|]/);
	});
});

describe('parseLoudness', () => {
	it('reads what the processor writes', () => {
		const raw = {
			version: 1,
			loudness_tag: LOUDNESS_TAG,
			integrated_lufs: -9.8,
			true_peak_dbtp: 0.4,
			loudness_range_lu: 5.2,
			source: 'stems',
			seconds: 241.3,
			seconds_taken: 1.2
		};
		expect(parseLoudness(raw)).toEqual({
			loudnessTag: LOUDNESS_TAG,
			integratedLufs: -9.8,
			truePeakDbtp: 0.4,
			loudnessRangeLu: 5.2,
			seconds: 241.3
		});
	});

	it('keeps nulls for silence and refuses junk', () => {
		const silent = { loudness_tag: LOUDNESS_TAG, integrated_lufs: null, true_peak_dbtp: null, loudness_range_lu: null, seconds: 3 };
		expect(parseLoudness(silent)?.integratedLufs).toBeNull();
		expect(parseLoudness({ ...silent, integrated_lufs: 'loud' })).toBeNull();
		expect(parseLoudness({ ...silent, loudness_tag: 3 })).toBeNull();
		expect(parseLoudness(null)).toBeNull();
	});
});

describe('settings', () => {
	it('parses a valid change and refuses bad values', () => {
		expect(parseSoundSettings({ evenVolume: false })).toEqual({ evenVolume: false });
		expect(parseSoundSettings({ target: -14, quietSongs: 'limiter' })).toEqual({ target: -14, quietSongs: 'limiter' });
		expect(parseSoundSettings({ target: -15 })).toBeNull();
		expect(parseSoundSettings({ quietSongs: 'loud' })).toBeNull();
		expect(parseSoundSettings({ evenVolume: 'yes' })).toBeNull();
		expect(parseSoundSettings({})).toBeNull();
	});

	it('fills in saved settings from the defaults', () => {
		expect(upgradeSound(undefined)).toEqual(DEFAULT_SOUND);
		expect(upgradeSound({ target: -20 })).toEqual({ ...DEFAULT_SOUND, target: -20 });
		expect(upgradeSound({ target: 99 })).toEqual(DEFAULT_SOUND);
		expect(upgradeSound({ evenVolume: false, target: 99 })).toEqual({ ...DEFAULT_SOUND, evenVolume: false });
	});

	it('defaults to on, standard and clip-safe', () => {
		expect(DEFAULT_SOUND).toMatchObject({ evenVolume: true, target: -18, quietSongs: 'clip-safe' });
		expect(DEFAULT_SOUND.mics.on).toBe(false);
		expect(dbToGain(0)).toBe(1);
	});
});

describe('room', () => {
	const context = () => ({ now: 0, newId: () => 'id1' });

	it('starts with the default sound settings and keeps them across an upgrade', () => {
		expect(emptyRoom('ABCD').sound).toEqual(DEFAULT_SOUND);
		const { sound: _dropped, ...older } = emptyRoom('ABCD');
		expect(upgradeRoom(older).sound).toEqual(DEFAULT_SOUND);
		expect(upgradeRoom({ ...older, sound: { ...DEFAULT_SOUND, evenVolume: false } }).sound.evenVolume).toBe(false);
	});

	it('lets only the host change sound settings', () => {
		const room = emptyRoom('ABCD');
		const message = parseClientMessage(JSON.stringify({ type: 'sound', sound: { evenVolume: false, target: -16 } }));
		expect(message).toEqual({ type: 'sound', sound: { evenVolume: false, target: -16 } });
		if (!message) throw new Error('expected a message');
		expect(ALLOWED.guest).not.toContain('sound');
		const changed = applyMessage(room, message, 'admin', context());
		expect(changed.kind === 'state' && changed.state.sound).toEqual({ ...DEFAULT_SOUND, evenVolume: false, target: -16 });
		expect(parseClientMessage(JSON.stringify({ type: 'sound', sound: { target: 3 } }))).toBeNull();
	});
});
