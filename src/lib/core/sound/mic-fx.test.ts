import { describe, expect, it } from 'vitest';
import {
	DEFAULT_MIC_FX,
	DEFAULT_MIC_MONITOR,
	PRESET_FX,
	changeMicMonitor,
	fineTuneChange,
	fxFor,
	micVolume,
	monitorPlan,
	newHowls,
	parseMicMonitorChange,
	presetChange,
	upgradeMicMonitor,
	playsHere,
	volumeGain,
	cutFeedback,
	meterShare,
	setLevelInput,
	parseMicFx,
	CUT,
	INPUT_DB,
	SET_LEVEL,
	type MicMonitorSettings,
	type MonitorStatus
} from './mic-fx.ts';
import { DEFAULT_MICS, emptyRoom, type Mic } from '../room/queue.ts';
import { parseClientMessage } from '../room/protocol.ts';
import { applyMessage } from '../room/room.ts';

const mix = { mic1: 70, mic2: 40, muted: [] as string[] };
const on = (change: Partial<MicMonitorSettings> = {}): MicMonitorSettings => ({ ...DEFAULT_MIC_MONITOR, on: true, ...change });

describe('presets and fine tune', () => {
	it('a preset sets reverb and echo but leaves tone and compressor alone', () => {
		const settings = changeMicMonitor(on(), { fx: { mic1: { compressor: 'strong', bass: 2 } } });
		const next = changeMicMonitor(settings, { fx: { mic1: presetChange('stadium') } });
		expect(fxFor(next, 'mic1')).toMatchObject({ preset: 'stadium', ...PRESET_FX.stadium, compressor: 'strong', bass: 2 });
	});

	it('dry turns every effect off', () => {
		expect(PRESET_FX.dry).toMatchObject({ reverb: 0, echo: 0 });
	});

	it('fine tune marks the mic custom unless it lands back on a preset', () => {
		const hall = { ...DEFAULT_MIC_FX, ...presetChange('hall') };
		expect(fineTuneChange(hall, { echo: 10 })).toEqual({ echo: 10, preset: 'custom' });
		expect(fineTuneChange({ ...hall, preset: 'custom', echo: 10 }, { echo: 0 })).toEqual({ echo: 0, preset: 'hall' });
	});

	it('unknown mics use the defaults: Room, light compressor', () => {
		expect(fxFor(DEFAULT_MIC_MONITOR, 'mic9')).toEqual(DEFAULT_MIC_FX);
		expect(DEFAULT_MIC_FX).toMatchObject({ preset: 'room', compressor: 'light' });
	});
});

describe('parsing and saving', () => {
	it('accepts a valid change and refuses bad values', () => {
		expect(parseMicMonitorChange({ on: true, output: 'Laptop speakers' })).toEqual({ on: true, output: 'Laptop speakers' });
		expect(parseMicMonitorChange({ output: null })).toEqual({ output: null });
		expect(parseMicMonitorChange({ fx: { mic1: { reverb: 35, space: 'hall' } } })).toEqual({ fx: { mic1: { reverb: 35, space: 'hall' } } });
		expect(parseMicMonitorChange({ fx: { mic1: { reverb: 101 } } })).toBeNull();
		expect(parseMicMonitorChange({ fx: { mic1: { space: 'cave' } } })).toBeNull();
		expect(parseMicMonitorChange({ tipSeen: 'yes' })).toBeNull();
		expect(parseMicMonitorChange({ output: '' })).toBeNull();
		expect(parseMicMonitorChange({})).toBeNull();
	});

	it('keeps the good parts of saved settings', () => {
		const saved = { on: true, tipSeen: 'broken', fx: { mic1: { reverb: 50 }, mic2: { reverb: 'loud' } } };
		const settings = upgradeMicMonitor(saved);
		expect(settings.on).toBe(true);
		expect(settings.tipSeen).toBe(false);
		expect(settings.fx.mic1.reverb).toBe(50);
		expect(settings.fx.mic2).toBeUndefined();
		expect(upgradeMicMonitor(null)).toEqual(DEFAULT_MIC_MONITOR);
	});

	it('takes a screen id as the player, or null', () => {
		expect(parseMicMonitorChange({ on: true, player: 'a1b2c3d4e5f6' })).toEqual({ on: true, player: 'a1b2c3d4e5f6' });
		expect(parseMicMonitorChange({ player: null })).toEqual({ player: null });
		expect(parseMicMonitorChange({ player: 'short' })).toBeNull();
		expect(parseMicMonitorChange({ player: 'has spaces in it' })).toBeNull();
		expect(upgradeMicMonitor({ on: true, player: 'a1b2c3d4e5f6' }).player).toBe('a1b2c3d4e5f6');
	});
});

describe('playsHere', () => {
	it('is true only on the screen that turned the mics on, while they are on', () => {
		expect(playsHere({ on: true, player: 'screen-one' }, 'screen-one')).toBe(true);
		expect(playsHere({ on: true, player: 'screen-one' }, 'screen-two')).toBe(false);
		expect(playsHere({ on: false, player: 'screen-one' }, 'screen-one')).toBe(false);
		expect(playsHere({ on: true, player: null }, 'screen-one')).toBe(false);
	});
});

describe('monitorPlan', () => {
	const wired: Mic[] = [
		{ id: 'mic1', label: 'Mic 1', kind: 'wired', singer: null, deviceId: 'dev-a', channel: 0, delay: null },
		{ id: 'mic2', label: 'Mic 2', kind: 'wired', singer: null, deviceId: 'dev-a', channel: 1, delay: null },
		{ id: 'phone1', label: 'Mic 3', kind: 'phone', singer: 'Alex', deviceId: 'phone-x', delay: null }
	];

	it('plays wired mics only, by device name, with the mixer faders as volume', () => {
		const plan = monitorPlan(wired, mix, on({ fx: { mic2: { ...DEFAULT_MIC_FX, ...presetChange('echo') } } }), { 'dev-a': 'Scarlett 2i2 USB' });
		expect(plan.enabled).toBe(true);
		expect(plan.mics.map((m) => m.id)).toEqual(['mic1', 'mic2']);
		expect(plan.mics[0]).toMatchObject({ input: 'Scarlett 2i2 USB', channel: 0, fx: { volume: 70, reverb: 20 } });
		expect(plan.mics[1]).toMatchObject({ channel: 1, fx: { volume: 40, echo: 35 } });
		expect('preset' in plan.mics[0].fx).toBe(false);
	});

	it('turns every mic down with the master volume, and off while it is muted', () => {
		const settings = on({ fx: { mic2: { ...DEFAULT_MIC_FX, ...presetChange('echo') } } });
		expect(monitorPlan(wired, { ...mix, master: 50 }, settings).mics.map((m) => m.fx.volume)).toEqual([35, 20]);
		expect(monitorPlan(wired, { ...mix, master: 50, muted: ['master'] }, settings).mics.map((m) => m.fx.volume)).toEqual([0, 0]);
		// Master past 100 lifts the song only, so the mics stay at their own level.
		expect(monitorPlan(wired, { ...mix, master: 150 }, settings).mics.map((m) => m.fx.volume)).toEqual(monitorPlan(wired, mix, settings).mics.map((m) => m.fx.volume));
	});

	it('is off when switched off or when there are no wired mics', () => {
		expect(monitorPlan(wired, mix, DEFAULT_MIC_MONITOR).enabled).toBe(false);
		expect(monitorPlan(wired.slice(2), mix, on()).enabled).toBe(false);
	});

	it('uses the default input when the label is unknown', () => {
		expect(monitorPlan(DEFAULT_MICS, mix, on()).mics[0].input).toBeNull();
	});

	it('other mics use their own volume', () => {
		const settings = changeMicMonitor(on(), { fx: { mic3: { volume: 55 } } });
		expect(micVolume({ id: 'mic3' }, mix, settings)).toBe(55);
		expect(micVolume({ id: 'mic2' }, mix, settings)).toBe(40);
	});
});

describe('status', () => {
	const status = (howls: number): MonitorStatus => ({
		running: true,
		error: null,
		output: 'Speakers',
		latencyMs: 12,
		underruns: 0,
		mics: [{ id: 'mic1', input: 'USB', levelDb: -20, howls, cuts: 0 }]
	});

	it('spots a new howl', () => {
		expect(newHowls(null, status(0))).toEqual([]);
		expect(newHowls(status(0), status(1))).toEqual(['mic1']);
		expect(newHowls(status(1), status(1))).toEqual([]);
	});

});

describe('volume curve', () => {
	it('maps levels to gain: 0 silent, 70 unity, 100 about +6 dB', () => {
		expect(volumeGain(0)).toBe(0);
		expect(volumeGain(70)).toBeCloseTo(1, 6);
		expect(20 * Math.log10(volumeGain(100))).toBeCloseTo(6, 6);
		expect(20 * Math.log10(volumeGain(35))).toBeCloseTo(-20, 6);
	});
});

describe('room', () => {
	it('lets the host change mic settings through the sound message', () => {
		const message = parseClientMessage(JSON.stringify({ type: 'sound', sound: { mics: { on: true, fx: { mic1: { reverb: 40 } } } } }));
		if (!message) throw new Error('expected a message');
		const changed = applyMessage(emptyRoom('ABCD'), message, 'admin', { now: 0, newId: () => 'x' });
		if (changed.kind !== 'state') throw new Error('expected state');
		expect(changed.state.sound.mics.on).toBe(true);
		expect(changed.state.sound.mics.fx.mic1).toMatchObject({ reverb: 40, compressor: 'light' });
		expect(changed.state.sound.speakerTone).toEqual({ bass: 0, treble: 0 });
		expect(applyMessage(emptyRoom('ABCD'), message, 'guest', { now: 0, newId: () => 'x' }).kind).toBe('error');
	});
});

describe('new sound controls', () => {
	it('starts with the new steps doing nothing', () => {
		expect(DEFAULT_MIC_FX).toMatchObject({ input: 0, gate: false, bass: 0, treble: 0, deEss: false });
	});

	it('has no switch for the steps that are always on (Trevor, 2026-12-05)', () => {
		expect(parseMicMonitorChange({ howlGuard: false, limiter: false })).toBeNull();
		expect(parseMicFx({ lowCut: false, presence: true })).toEqual({});
		expect(upgradeMicMonitor({ howlGuard: false, limiter: false })).toEqual(DEFAULT_MIC_MONITOR);
	});

	it('checks input level, bass and treble ranges', () => {
		expect(parseMicFx({ input: 6.4, bass: -2, treble: 3, gate: true, deEss: true })).toEqual({ input: 6, bass: -2, treble: 3, gate: true, deEss: true });
		expect(parseMicFx({ input: INPUT_DB.max + 1 })).toBeNull();
		expect(parseMicFx({ bass: 7 })).toBeNull();
		expect(parseMicFx({ gate: 'yes' })).toBeNull();
	});

	it('maps dBFS to the meter', () => {
		expect(meterShare(0)).toBe(100);
		expect(meterShare(-60)).toBe(0);
		expect(meterShare(-90)).toBe(0);
		expect(meterShare(-30)).toBe(50);
		expect(meterShare(-Infinity)).toBe(0);
	});

	it('Set level puts the loud parts about 10 dB under clipping', () => {
		const sung = [...Array(40).fill(-20), ...Array(60).fill(-30), -80, -90];
		expect(setLevelInput(sung)).toBe(SET_LEVEL.targetDb + 20);
		expect(setLevelInput(Array(50).fill(-3))).toBe(-7);
	});

	it('Set level stays within range and needs enough singing', () => {
		expect(setLevelInput(Array(50).fill(-49))).toBe(INPUT_DB.max);
		expect(setLevelInput(Array(5).fill(-20))).toBeNull();
		expect(setLevelInput(Array(50).fill(-80))).toBeNull();
	});

	it('the feedback guard cuts a new ringing note, and turns the mic down for one already cut', () => {
		const first = cutFeedback([], 2500);
		expect(first).toEqual({ cuts: [2500], duck: false });
		expect(cutFeedback(first.cuts, 2600)).toEqual({ cuts: [2500], duck: true });
		expect(cutFeedback(first.cuts, 3150)).toEqual({ cuts: [2500, 3150], duck: false });
		const full = Array.from({ length: CUT.max }, (_, i) => 500 * 2 ** i);
		expect(cutFeedback(full, 700).duck).toBe(true);
	});
});
