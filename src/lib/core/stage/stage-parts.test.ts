import { describe, expect, it } from 'vitest';
import { DEFAULT_DISPLAY, JOIN_CODE_FLASH_MS, emptyRoom, upgradeRoom } from '../room/queue.ts';
import { applyMessage } from '../room/room.ts';
import { parseClientMessage } from '../room/protocol.ts';
import { stageParts } from './stage-parts.ts';

const shown = (joinCode: 'always' | 'between' | 'hidden', singing: boolean, shownUntil = 0, now = 1000) =>
	stageParts({ ...DEFAULT_DISPLAY, joinCode }, singing, shownUntil, now).joinCode;

describe('stage parts', () => {
	it('shows every part by default, with the scan code only between songs', () => {
		expect(stageParts(DEFAULT_DISPLAY, false, 0, 0)).toEqual({ upNext: true, joinCode: true, roomCode: false, phones: true, facts: true });
		// While a song plays the scan code hides, so the room code in the top bar shows instead.
		expect(stageParts(DEFAULT_DISPLAY, true, 0, 0)).toMatchObject({ joinCode: false, roomCode: true });
		expect(stageParts(DEFAULT_DISPLAY, true, 0, 0).joinCode).toBe(false);
	});

	it('follows the scan code choice', () => {
		expect([shown('always', true), shown('always', false)]).toEqual([true, true]);
		expect([shown('between', true), shown('between', false)]).toEqual([false, true]);
		expect([shown('hidden', true), shown('hidden', false)]).toEqual([false, false]);
	});

	it('shows the scan code while the host asked for it, then goes back to the choice', () => {
		expect(shown('hidden', true, 2000, 1999)).toBe(true);
		expect(shown('hidden', true, 2000, 2000)).toBe(false);
	});

	it('hides the parts the host switched off', () => {
		const parts = stageParts({ ...DEFAULT_DISPLAY, upNext: false, roomCode: false, phones: false, facts: false }, false, 0, 0);
		expect(parts).toMatchObject({ upNext: false, roomCode: false, phones: false, facts: false });
	});
});

describe('stage part settings', () => {
	const context = { now: 5000, newId: () => 'id' };

	it('reads the new display fields and refuses bad values', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { upNext: false, joinCode: 'hidden' } }))).toEqual({
			type: 'display',
			display: { upNext: false, joinCode: 'hidden' }
		});
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { joinCode: 'sometimes' } }))).toBeNull();
		expect(parseClientMessage(JSON.stringify({ type: 'display', display: { phones: 'no' } }))).toBeNull();
	});

	it('lets only the host show the scan code for a minute', () => {
		expect(parseClientMessage(JSON.stringify({ type: 'showJoinCode' }))).toEqual({ type: 'showJoinCode' });
		const result = applyMessage(emptyRoom('ABCD'), { type: 'showJoinCode' }, 'admin', context);
		expect(result.kind === 'state' && result.state.joinShownUntil).toBe(5000 + JOIN_CODE_FLASH_MS);
		expect(applyMessage(emptyRoom('ABCD'), { type: 'showJoinCode' }, 'guest', context).kind).toBe('error');
	});

	it('gives a saved room from before these settings every part shown', () => {
		const saved = emptyRoom('ABCD') as unknown as Record<string, unknown>;
		const display = { ...(saved.display as Record<string, unknown>) };
		for (const key of ['upNext', 'roomCode', 'phones', 'facts', 'joinCode']) delete display[key];
		delete saved.joinShownUntil;
		const room = upgradeRoom({ ...saved, display, code: 'ABCD' } as unknown as Parameters<typeof upgradeRoom>[0]);
		expect(room.display).toMatchObject({ upNext: true, roomCode: true, phones: true, facts: true, joinCode: 'between' });
		expect(room.joinShownUntil).toBe(0);
	});
});
