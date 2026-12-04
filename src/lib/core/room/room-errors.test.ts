import { describe, expect, it } from 'vitest';
import { isRoomErrorReason, ROOM_ERRORS } from './room-errors.ts';

describe('room error reasons', () => {
	it('are unique codes, not sentences', () => {
		expect(new Set(ROOM_ERRORS).size).toBe(ROOM_ERRORS.length);
		for (const reason of ROOM_ERRORS) expect(reason).toMatch(/^[a-z]+(-[a-z]+)*$/);
	});
	it('tells its own reasons from anything else', () => {
		expect(isRoomErrorReason('queue-full')).toBe(true);
		expect(isRoomErrorReason('Queue is full.')).toBe(false);
		expect(isRoomErrorReason(3)).toBe(false);
	});
});
