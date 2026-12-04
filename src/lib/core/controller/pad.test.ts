import { describe, expect, it } from 'vitest';
import {
	actionFor,
	brandOf,
	buttonFor,
	DEFAULT_PAD_SETTINGS,
	glyphsFor,
	padLayout,
	ignoredPads,
	isPadButton,
	PAD_BUTTONS,
	parsePadSettings,
	repeatsBy,
	REPEAT_DELAY_MS,
	REPEAT_EVERY_MS,
	STANDARD_BUTTONS,
	stickDirection
} from './pad.ts';

describe('brandOf', () => {
	it('knows controllers by USB vendor', () => {
		expect(brandOf({ name: 'Wireless Controller', vendor: 0x054c })).toBe('playstation');
		expect(brandOf({ name: 'Pro Controller', vendor: 0x057e })).toBe('switch');
		expect(brandOf({ name: 'Steam Deck', vendor: 0x28de })).toBe('steamdeck');
		expect(brandOf({ name: 'Xbox Wireless Controller', vendor: 0x045e })).toBe('xbox');
	});

	it('reads the names browsers give', () => {
		expect(brandOf({ name: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', vendor: null })).toBe('playstation');
		expect(brandOf({ name: '057e-2009-Pro Controller', vendor: null })).toBe('switch');
		expect(brandOf({ name: 'DualSense Wireless Controller', vendor: null })).toBe('playstation');
		expect(brandOf({ name: 'Steam Virtual Gamepad', vendor: null })).toBe('steamdeck');
	});

	it('gives unknown pads Xbox pictures', () => {
		expect(brandOf({ name: '8BitDo SN30 Pro', vendor: 0x2dc8 })).toBe('xbox');
		expect(brandOf({ name: '', vendor: null })).toBe('xbox');
	});
});

describe('ignoredPads', () => {
	const deck = { id: 'deck', name: 'Steam Deck', vendor: 0x28de, product: 0x1205 };
	const virtual = { id: 'virtual', name: 'Steam Virtual Gamepad', vendor: 0x28de, product: 0x11ff };
	const xbox = { id: 'xbox', name: 'Xbox Controller', vendor: 0x045e, product: 0x0b13 };

	it('drops the real Deck controller while Steam stands in for it', () => {
		expect([...ignoredPads([deck, virtual, xbox])]).toEqual(['deck']);
	});

	it('keeps everything without Steam', () => {
		expect(ignoredPads([deck, xbox]).size).toBe(0);
	});
});

describe('settings', () => {
	it('starts with everything on except the Steam keyboard and vibration', () => {
		expect(DEFAULT_PAD_SETTINGS).toMatchObject({ enabled: true, hints: true, keyboard: true, steamKeyboard: false, rumble: false });
	});

	it('keeps defaults for missing or broken values', () => {
		expect(parsePadSettings(null)).toEqual(DEFAULT_PAD_SETTINGS);
		expect(parsePadSettings({ hints: 'yes', glyphs: 'sega', confirm: 'north' })).toEqual(DEFAULT_PAD_SETTINGS);
		expect(parsePadSettings({ enabled: false, glyphs: 'switch', confirm: 'east' })).toMatchObject({ enabled: false, glyphs: 'switch', confirm: 'east' });
		// The words choice was removed (Trevor, 2026-12-04); a saved one goes back to matching the controller.
		expect(parsePadSettings({ glyphs: 'words' }).glyphs).toBe('auto');
	});

	it('shows the pinned pictures, else the ones for the pad in use', () => {
		expect(glyphsFor(DEFAULT_PAD_SETTINGS, 'switch')).toBe('switch');
		expect(glyphsFor(DEFAULT_PAD_SETTINGS, null)).toBe('xbox');
		expect(glyphsFor({ ...DEFAULT_PAD_SETTINGS, glyphs: 'playstation' }, 'switch')).toBe('playstation');
	});
});

describe('actionFor', () => {
	it('selects with the bottom button and goes back with the right one', () => {
		expect(actionFor('south', DEFAULT_PAD_SETTINGS)).toBe('select');
		expect(actionFor('east', DEFAULT_PAD_SETTINGS)).toBe('back');
	});

	it('swaps them for Nintendo style', () => {
		const nintendo = { confirm: 'east' as const };
		expect(actionFor('east', nintendo)).toBe('select');
		expect(actionFor('south', nintendo)).toBe('back');
		expect(buttonFor('select', nintendo)).toBe('east');
	});

	it('leaves the guide button to Steam and the system', () => {
		expect(actionFor('guide', DEFAULT_PAD_SETTINGS)).toBeNull();
	});

	it('gives every action in the layout exactly one button', () => {
		const actions = PAD_BUTTONS.map((button) => actionFor(button, DEFAULT_PAD_SETTINGS)).filter((action) => action !== null);
		expect(new Set(actions).size).toBe(actions.length);
	});
});

describe('buttons', () => {
	it('names every standard-mapping button', () => {
		expect(STANDARD_BUTTONS).toHaveLength(17);
		expect(STANDARD_BUTTONS.every(isPadButton)).toBe(true);
		expect(STANDARD_BUTTONS[0]).toBe('south');
		expect(STANDARD_BUTTONS[12]).toBe('up');
	});
});

describe('stickDirection', () => {
	it('needs a firm push to start', () => {
		expect(stickDirection(0.5, 0, null)).toBeNull();
		expect(stickDirection(0.7, 0.1, null)).toBe('right');
		expect(stickDirection(0, -0.9, null)).toBe('up');
	});

	it('holds until the stick comes most of the way back', () => {
		expect(stickDirection(0.4, 0, 'right')).toBe('right');
		expect(stickDirection(0.3, 0, 'right')).toBeNull();
	});

	it('does not flip on a diagonal while held', () => {
		expect(stickDirection(0.6, 0.7, 'right')).toBe('right');
		expect(stickDirection(-0.7, 0, 'right')).toBe('left');
	});
});

describe('repeatsBy', () => {
	it('waits, then repeats steadily', () => {
		expect(repeatsBy(0, REPEAT_DELAY_MS - 1)).toBe(0);
		expect(repeatsBy(0, REPEAT_DELAY_MS)).toBe(1);
		expect(repeatsBy(0, REPEAT_DELAY_MS + REPEAT_EVERY_MS)).toBe(2);
	});
});

describe('padLayout', () => {
	const used = (rows: { part: string; action: unknown }[]) => Object.fromEntries(rows.map((row) => [row.part, row.action]));

	it('names what every button does, side by side', () => {
		const layout = padLayout(DEFAULT_PAD_SETTINGS);
		expect(used(layout.left)).toEqual({ lt: 'scrollUp', lb: 'previousSection', select: 'help', dpad: 'move', leftStick: 'move', lstick: null });
		expect(used(layout.right)).toEqual({
			rt: 'scrollDown',
			rb: 'nextSection',
			start: 'pause',
			north: 'extra',
			west: 'grab',
			east: 'back',
			south: 'select',
			rightStick: null,
			rstick: null,
			guide: null
		});
	});

	it('swaps select and back with the Nintendo-style setting', () => {
		const right = used(padLayout({ confirm: 'east' }).right);
		expect(right.east).toBe('select');
		expect(right.south).toBe('back');
	});

	it('agrees with the button rules for every button it shows', () => {
		const { left, right } = padLayout(DEFAULT_PAD_SETTINGS);
		for (const row of [...left, ...right]) {
			if (isPadButton(row.part)) expect(row.action).toBe(actionFor(row.part, DEFAULT_PAD_SETTINGS));
		}
	});
});
