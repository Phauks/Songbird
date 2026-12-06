import { describe, expect, it } from 'vitest';
import { MASTER, masterShare, micMasterShare } from './master.ts';
import { muteChange } from './mixer.ts';
import { DEFAULT_MIX } from '../room/queue.ts';
import { parseClientMessage } from '../room/protocol.ts';

describe('master volume', () => {
	it('starts at full and scales by its slider', () => {
		expect(DEFAULT_MIX.master).toBe(100);
		expect(masterShare(DEFAULT_MIX)).toBe(1);
		expect(masterShare({ master: 40, muted: [] })).toBe(0.4);
		expect(masterShare({})).toBe(1);
	});

	it('mutes everything and keeps its level for when it comes back', () => {
		const muted = { ...DEFAULT_MIX, master: 60, ...muteChange(DEFAULT_MIX, MASTER) };
		expect(masterShare(muted)).toBe(0);
		expect(masterShare({ ...muted, ...muteChange(muted, MASTER) })).toBe(0.6);
	});

	it('is a mix level the host can send', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { master: 30 } }))).toEqual({ type: 'mix', mix: { master: 30 } });
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { master: 130 } }))).toEqual({ type: 'mix', mix: { master: 130 } });
		expect(parseClientMessage(JSON.stringify({ type: 'mix', mix: { master: 151 } }))).toBeNull();
	});

	it('goes past 100 for the song, but never lifts the mics past their own level', () => {
		expect(masterShare({ master: 150, muted: [] })).toBe(1.5);
		expect(micMasterShare({ master: 150, muted: [] })).toBe(1);
		expect(micMasterShare({ master: 40, muted: [] })).toBe(0.4);
		expect(micMasterShare({ master: 150, muted: [MASTER] })).toBe(0);
	});
});
