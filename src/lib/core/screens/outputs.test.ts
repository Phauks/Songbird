import { describe, expect, it } from 'vitest';
import {
	delayMs,
	noSound,
	outputRows,
	parseSoundChange,
	parseSoundChoices,
	playsSound,
	readOutputId,
	soundByDefault,
	withSoundChoice,
	type OutputInfo
} from './outputs.ts';
import { parseScreens, withScreen, withScreenSound } from './screens.ts';

const SCREEN = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

describe('which devices play the song', () => {
	it('plays on every Soundstage and on no host screen until the host chooses', () => {
		expect(soundByDefault('screen')).toBe(true);
		expect(soundByDefault('stage')).toBe(true);
		expect(soundByDefault('host')).toBe(false);
		expect(playsSound('host', undefined)).toBe(false);
		expect(playsSound('host', true)).toBe(true);
		expect(playsSound('screen', false)).toBe(false);
	});

	it('reads output ids from tabs and from screens, nothing else', () => {
		expect(readOutputId('tab-12345678')).toBe('tab-12345678');
		expect(readOutputId(SCREEN)).toBe(SCREEN);
		expect(readOutputId('short')).toBeNull();
		expect(readOutputId('has space 123')).toBeNull();
		expect(readOutputId(12345678)).toBeNull();
	});

	it('keeps the host choices as stored, dropping anything else', () => {
		expect(parseSoundChoices({ 'tab-12345678': true, bad: false, 'tab-87654321': 'yes' })).toEqual({ 'tab-12345678': true });
		expect(parseSoundChoices(null)).toEqual({});
		expect(parseSoundChoices([true])).toEqual({});
		expect(withSoundChoice({ 'tab-12345678': true }, 'tab-12345678', false)).toEqual({ 'tab-12345678': false });
	});

	it('takes a switch from the card only with an id and on or off', () => {
		expect(parseSoundChange({ id: 'tab-12345678', on: true })).toEqual({ id: 'tab-12345678', on: true });
		expect(parseSoundChange({ id: 'tab-12345678', on: 'true' })).toBeNull();
		expect(parseSoundChange({ id: 'x', on: true })).toBeNull();
		expect(parseSoundChange(null)).toBeNull();
	});

	it('remembers only "off" with a screen, and keeps it when the screen is renamed', () => {
		const screens = [{ id: SCREEN, name: 'Living room' }, { id: OTHER, name: 'Kitchen' }];
		const off = withScreenSound(screens, SCREEN, false);
		expect(off[0]).toEqual({ id: SCREEN, name: 'Living room', sound: false });
		expect(withScreen(off, { id: SCREEN, name: 'Den' })[0]).toEqual({ id: SCREEN, name: 'Den', sound: false });
		expect(withScreenSound(off, SCREEN, true)[0]).toEqual({ id: SCREEN, name: 'Living room' });
		expect(parseScreens(off)).toEqual(off);
		expect(parseScreens([{ id: SCREEN, name: 'Den', sound: 'no' }])).toEqual([{ id: SCREEN, name: 'Den' }]);
	});

	it('lists this host screen first, then host screens that play, screens added by code, and other Soundstages', () => {
		const outputs: OutputInfo[] = [
			{ id: 'stage-1234567', kind: 'stage', name: 'Chrome on Windows', online: true, sound: true },
			{ id: 'host-other-12', kind: 'host', name: 'Chrome on Android', online: true, sound: false },
			{ id: 'host-loud-123', kind: 'host', name: 'Safari on iPad', online: true, sound: true },
			{ id: SCREEN, kind: 'screen', name: 'Living room', online: false, sound: true }
		];
		const rows = outputRows(outputs, 'host-here-123');
		expect(rows.map((row) => row.id)).toEqual(['host-here-123', 'host-loud-123', SCREEN, 'stage-1234567']);
		expect(rows[0]).toMatchObject({ kind: 'host', sound: false, online: true });
		const here = { id: 'host-here-123', kind: 'host' as const, name: 'Edge on Windows', online: true, sound: true, delay: 0.02 };
		expect(outputRows([...outputs, here], 'host-here-123')[0]).toEqual(here);
	});

	it('warns only when nothing connected plays the song', () => {
		const row = (online: boolean, sound: boolean): OutputInfo => ({ id: 'x-12345678', kind: 'screen', name: 'A', online, sound });
		expect(noSound([])).toBe(true);
		expect(noSound([row(true, false), row(false, true)])).toBe(true);
		expect(noSound([row(true, true)])).toBe(false);
	});

	it('shows delays in whole milliseconds', () => {
		expect(delayMs(0.2504)).toBe(250);
		expect(delayMs(0)).toBe(0);
	});
});
