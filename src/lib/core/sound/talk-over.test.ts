import { describe, expect, it } from 'vitest';
import type { Mic } from '../room/queue.ts';
import { DEFAULT_DUCK, DUCK_DB, QUIET_TALK, SPEAKER_TONE_HZ, TALK, duckGain, duckMic, parseDuck, parseSpeakerTone, talkStep, type TalkState } from './talk-over.ts';
import { talkMic } from './talk-mic.ts';
import { DEFAULT_SOUND, changeSound, parseSoundSettings, upgradeSound } from './sound.ts';
import { monitorPlan } from './mic-fx.ts';
import { applyMessage } from '../room/room.ts';
import { parseClientMessage } from '../room/protocol.ts';

const wired = (id: string, singer: string | null = null) => ({ id, kind: 'wired', singer }) as unknown as Mic;

describe('lower music for speech', () => {
	it('is off by default and checks its settings', () => {
		expect(DEFAULT_DUCK).toEqual({ on: false, mic: null, depth: 'half' });
		expect(parseDuck({ on: true, mic: 'mic2', depth: 'lot' })).toEqual({ on: true, mic: 'mic2', depth: 'lot' });
		expect(parseDuck({ depth: 'all' })).toBeNull();
		expect(parseDuck({ on: 'yes' })).toBeNull();
		expect(parseDuck({})).toBeNull();
	});

	it('listens to the chosen wired mic, else the first', () => {
		const mics = [{ id: 'phone1', kind: 'phone' } as unknown as Mic, wired('mic1'), wired('mic2')];
		expect(duckMic({ ...DEFAULT_DUCK, mic: 'mic2' }, mics)?.id).toBe('mic2');
		expect(duckMic({ ...DEFAULT_DUCK, mic: 'gone' }, mics)?.id).toBe('mic1');
		expect(duckMic(DEFAULT_DUCK, [])).toBeNull();
	});

	it('never listens to a mic held by someone singing the song now', () => {
		const sound = { mics: { duck: { ...DEFAULT_DUCK, on: true } } };
		const mics = [wired('mic1', 'Ana')];
		const playing = { singer: 'ana', with: [] } as never;
		expect(talkMic({ mics, nowPlaying: null, sound })?.id).toBe('mic1');
		expect(talkMic({ mics, nowPlaying: playing, sound })).toBeNull();
		expect(talkMic({ mics: [wired('mic1')], nowPlaying: playing, sound })?.id).toBe('mic1');
		expect(talkMic({ mics, nowPlaying: null, sound: { mics: { duck: DEFAULT_DUCK } } })).toBeNull();
	});

	it('tells the room when talk starts, repeats while it goes on, and says when it stops', () => {
		let state: TalkState = QUIET_TALK;
		const step = (db: number, now: number) => {
			const out = talkStep(state, db, now);
			state = out.state;
			return out.send;
		};
		expect(step(-60, 0)).toBeNull();
		expect(step(-20, 100)).toBe(true);
		expect(step(-20, 300)).toBeNull();
		// A pause between words keeps it on.
		expect(step(-70, 800)).toBeNull();
		expect(step(-20, 1100)).toBe(true);
		expect(step(-70, 1100 + 900)).toBeNull();
		expect(step(-70, 1100 + TALK.refreshMs)).toBe(true);
		expect(step(-70, 1100 + TALK.holdMs)).toBe(false);
		expect(step(-70, 5000)).toBeNull();
	});

	it('never turns the music down while not allowed (setting off, or a singer on the mic)', () => {
		expect(talkStep(QUIET_TALK, -10, 0, false).send).toBeNull();
		const talking = talkStep(QUIET_TALK, -10, 0).state;
		expect(talkStep(talking, -10, 100, false).send).toBe(false);
	});

	it('lowers the song by the chosen amount until the talk goes stale', () => {
		const on = { ...DEFAULT_DUCK, on: true };
		expect(duckGain(on, 2000, 1000)).toBeCloseTo(10 ** (DUCK_DB.half / 20));
		expect(duckGain({ ...on, depth: 'lot' }, 2000, 1000)).toBeCloseTo(0.1);
		expect(duckGain(on, 2000, 2000)).toBe(1);
		expect(duckGain(DEFAULT_DUCK, 2000, 1000)).toBe(1);
	});

	it('keeps the duck settings in the mic settings', () => {
		const change = parseSoundSettings({ mics: { duck: { on: true, mic: 'mic2' } } });
		expect(change).not.toBeNull();
		const sound = changeSound(DEFAULT_SOUND, change!);
		expect(sound.mics.duck).toEqual({ on: true, mic: 'mic2', depth: 'half' });
		expect(upgradeSound({ mics: { duck: { depth: 'lot' } } }).mics.duck).toEqual({ on: false, mic: null, depth: 'lot' });
	});

	it('passes talk on from the host to every screen, and never from a guest', () => {
		const message = parseClientMessage(JSON.stringify({ type: 'talk', on: true }));
		expect(message).toEqual({ type: 'talk', on: true });
		expect(parseClientMessage(JSON.stringify({ type: 'talk', on: 'yes' }))).toBeNull();
		expect(applyMessage({} as never, message!, 'admin', { now: 0, newId: () => 'x' } as never)).toEqual({ kind: 'broadcast-only' });
	});
});

describe('speaker tone', () => {
	it('is flat by default and checks its settings', () => {
		expect(DEFAULT_SOUND.speakerTone).toEqual({ bass: 0, treble: 0 });
		expect(parseSpeakerTone({ bass: 2.4 })).toEqual({ bass: 2 });
		// 12 dB each way (Trevor, 2026-12-10: "Settings, stronger").
		expect(parseSpeakerTone({ treble: 12 })).toEqual({ treble: 12 });
		expect(parseSpeakerTone({ bass: -12 })).toEqual({ bass: -12 });
		expect(parseSpeakerTone({ treble: 13 })).toBeNull();
		expect(SPEAKER_TONE_HZ).toEqual({ bass: 250, treble: 4000 });
		expect(parseSoundSettings({ speakerTone: { bass: 'loud' } })).toBeNull();
	});

	it('changes one shelf at a time and keeps the other', () => {
		const sound = changeSound(changeSound(DEFAULT_SOUND, { speakerTone: { bass: 3 } }), { speakerTone: { treble: -2 } });
		expect(sound.speakerTone).toEqual({ bass: 3, treble: -2 });
		expect(upgradeSound({ speakerTone: { bass: 4, treble: 99 } }).speakerTone).toEqual({ bass: 0, treble: 0 });
		expect(upgradeSound({ speakerTone: { bass: 4 } }).speakerTone).toEqual({ bass: 4, treble: 0 });
	});

	it('goes to the mics too, so the songs and the mics sound alike', () => {
		const plan = monitorPlan([wired('mic1')], { mic1: 80, mic2: 80, muted: [] } as never, DEFAULT_SOUND.mics, {}, { bass: 2, treble: 1 });
		expect(plan.tone).toEqual({ bass: 2, treble: 1 });
	});
});
