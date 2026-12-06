import { describe, expect, it } from 'vitest';
import { emptyRoom, upgradeRoom } from '../room/queue.ts';
import { ALLOWED, parseClientMessage } from '../room/protocol.ts';
import { applyMessage } from '../room/room.ts';
import {
	DEFAULT_SOUND,
	LOUDNESS_TAG,
	MAX_BOOST_DB,
	dbToGain,
	parseLoudness,
	parseSoundSettings,
	songLevel,
	TARGET_LUFS,
	upgradeSound,
	type Loudness
} from './sound.ts';

const song = (integratedLufs: number | null, truePeakDbtp: number | null): Loudness => ({
	loudnessTag: LOUDNESS_TAG,
	integratedLufs,
	truePeakDbtp,
	loudnessRangeLu: 6,
	seconds: 200
});

describe('songLevel', () => {
	it('turns a loud master down to the target', () => {
		const level = songLevel(song(-9, 0.5));
		expect(level.gainDb).toBe(-9);
		expect(level.gain).toBeCloseTo(0.3548, 4);
		expect(level).toMatchObject({ reason: 'target' });
	});

	it('turns a quiet song up when its peaks allow', () => {
		expect(songLevel(song(-24, -10))).toMatchObject({ gainDb: 6, reason: 'target' });
	});

	it('brings a quiet song all the way up, past its peaks: the stage limiter catches them', () => {
		// -24 LUFS needs +6 dB; a -4 dBTP peak reaches +2 dBTP.
		expect(songLevel(song(-24, -4))).toMatchObject({ gainDb: 6, reason: 'target' });
		expect(songLevel(song(-18, 0.5))).toMatchObject({ gainDb: 0, reason: 'target' });
	});

	it('never boosts more than the maximum', () => {
		expect(songLevel(song(-45, -30))).toMatchObject({ gainDb: MAX_BOOST_DB, reason: 'max-boost' });
	});

	it('brings every song to Standard, -18 LUFS, with no setting (Trevor, 2026-12-06)', () => {
		expect(TARGET_LUFS).toBe(-18);
		expect(songLevel(song(-10, -12)).gainDb).toBe(-8);
	});

	it('leaves songs alone when unmeasured or silent', () => {
		expect(songLevel(null).reason).toBe('unmeasured');
		expect(songLevel(song(null, null)).reason).toBe('silent');
	});

	it('works without a peak reading', () => {
		expect(songLevel(song(-20, null))).toMatchObject({ gainDb: 2, reason: 'target' });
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
		expect(parseSoundSettings({ evenVolume: false })).toBeNull();
		// Volume and Very quiet songs are gone (Trevor, 2026-12-06): saved choices are ignored.
		expect(parseSoundSettings({ target: -14, quietSongs: 'limiter' })).toBeNull();
		expect(parseSoundSettings({ speakerTone: { bass: 3 } })).toEqual({ speakerTone: { bass: 3 } });
		expect(parseSoundSettings({})).toBeNull();
	});

	it('fills in saved settings from the defaults', () => {
		expect(upgradeSound(undefined)).toEqual(DEFAULT_SOUND);
		expect(upgradeSound({ target: -20, quietSongs: 'limiter' })).toEqual(DEFAULT_SOUND);
	});

	it('has no volume choices', () => {
		expect(DEFAULT_SOUND).not.toHaveProperty('target');
		expect(DEFAULT_SOUND).not.toHaveProperty('quietSongs');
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
		expect(upgradeRoom({ ...older, sound: { ...DEFAULT_SOUND, speakerTone: { bass: 2, treble: 0 } } }).sound.speakerTone.bass).toBe(2);
	});

	it('lets only the host change sound settings', () => {
		const room = emptyRoom('ABCD');
		const message = parseClientMessage(JSON.stringify({ type: 'sound', sound: { speakerTone: { treble: -2 } } }));
		expect(message).toEqual({ type: 'sound', sound: { speakerTone: { treble: -2 } } });
		if (!message) throw new Error('expected a message');
		expect(ALLOWED.guest).not.toContain('sound');
		const changed = applyMessage(room, message, 'admin', context());
		expect(changed.kind === 'state' && changed.state.sound).toEqual({ ...DEFAULT_SOUND, speakerTone: { bass: 0, treble: -2 } });
		expect(parseClientMessage(JSON.stringify({ type: 'sound', sound: { target: -16 } }))).toBeNull();
	});
});
