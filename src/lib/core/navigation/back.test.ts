import { describe, expect, it } from 'vitest';
import { entryLevel, guestLevels, historyMove, hostLevels, LEVEL_KEY, levelFor, levelsToClose } from './back.ts';

describe('back goes up a level', () => {
	it('reads the level an entry stands for, and the floor for any other entry', () => {
		expect(entryLevel({ [LEVEL_KEY]: 3 })).toBe(3);
		expect(entryLevel({ [LEVEL_KEY]: 3, 'sveltekit:history': 9 })).toBe(3);
		expect(entryLevel(null)).toBe(0);
		expect(entryLevel(undefined)).toBe(0);
		expect(entryLevel({})).toBe(0);
		expect(entryLevel({ [LEVEL_KEY]: '2' })).toBe(0);
		expect(entryLevel({ [LEVEL_KEY]: -1 })).toBe(0);
		expect(entryLevel({ [LEVEL_KEY]: 1.5 })).toBe(0);
	});

	it('puts a screen at home one entry over the floor', () => {
		expect(levelFor(0)).toBe(1);
		expect(levelFor(2)).toBe(3);
	});

	it('adds an entry for each new level, only after a tap', () => {
		expect(historyMove(0, 0, true)).toEqual({ add: [1] });
		expect(historyMove(1, 2, true)).toEqual({ add: [2, 3] });
		expect(historyMove(0, 2, false)).toBeNull();
		expect(historyMove(3, 2, true)).toBeNull();
	});

	it('steps back over entries for levels the screen closed by itself, tap or not', () => {
		expect(historyMove(4, 1, false)).toEqual({ back: 2 });
		expect(historyMove(2, 0, true)).toEqual({ back: 1 });
	});

	it('closes one level for each Back, and none at the floor of a screen at home', () => {
		// Two levels open: entries 1 (home), 2 and 3. Back lands on 2.
		expect(levelsToClose(2, 2)).toBe(1);
		expect(levelsToClose(1, 1)).toBe(1);
		expect(levelsToClose(0, 0)).toBe(0);
		// Entries that were never added (no tap yet) close what is open in one go.
		expect(levelsToClose(0, 2)).toBe(2);
		// A Back that lands where the screen already is closes nothing.
		expect(levelsToClose(3, 1)).toBe(0);
	});

	it('walks a host from a song page in Settings back to Queue, one level at a time', () => {
		let view = { away: true, section: true, library: false, pages: 1 };
		expect(hostLevels(view)).toEqual(['place', 'section', 'page']);
		view = { ...view, pages: 0 };
		expect(hostLevels(view)).toEqual(['place', 'section']);
		view = { ...view, section: false };
		expect(hostLevels(view)).toEqual(['place']);
		expect(hostLevels({ away: false, section: false, library: false, pages: 0 })).toEqual([]);
	});

	it('counts a library page in Songs and pages opened on top of it', () => {
		expect(hostLevels({ away: true, section: false, library: true, pages: 2 })).toEqual(['place', 'library', 'page', 'page']);
		// Pages opened from the top search over Queue.
		expect(hostLevels({ away: false, section: false, library: false, pages: 1 })).toEqual(['page']);
	});

	it('closes a guest mic panel or About this song before pages and the tab', () => {
		expect(guestLevels({ away: true, pages: 1, about: false, mic: true })).toEqual(['tab', 'page', 'mic']);
		expect(guestLevels({ away: false, pages: 0, about: true, mic: false })).toEqual(['about']);
		expect(guestLevels({ away: false, pages: 0, about: false, mic: false })).toEqual([]);
	});
});
