import { describe, expect, it } from 'vitest';
import { parseSideMenu, SIDE_MENU_DEFAULT, sideMenuLook } from './side-menu.ts';

describe('host side menu', () => {
	it('starts as the whole menu, with no opening on hover', () => {
		expect(SIDE_MENU_DEFAULT).toEqual({ collapsed: false, hover: false });
		expect(parseSideMenu(null)).toEqual(SIDE_MENU_DEFAULT);
		expect(parseSideMenu('')).toEqual(SIDE_MENU_DEFAULT);
	});

	it('reads the saved choice', () => {
		expect(parseSideMenu(JSON.stringify({ collapsed: true, hover: false }))).toEqual({ collapsed: true, hover: false });
		expect(parseSideMenu(JSON.stringify({ collapsed: true, hover: true }))).toEqual({ collapsed: true, hover: true });
		expect(parseSideMenu(JSON.stringify({ hover: true }))).toEqual({ collapsed: false, hover: true });
	});

	it('falls back to the default for anything unreadable', () => {
		expect(parseSideMenu('not json')).toEqual(SIDE_MENU_DEFAULT);
		expect(parseSideMenu('null')).toEqual(SIDE_MENU_DEFAULT);
		expect(parseSideMenu('"collapsed"')).toEqual(SIDE_MENU_DEFAULT);
		expect(parseSideMenu(JSON.stringify({ collapsed: 'yes', hover: 1 }))).toEqual(SIDE_MENU_DEFAULT);
	});

	it('never hands out the default object itself', () => {
		const choice = parseSideMenu(null);
		choice.collapsed = true;
		expect(SIDE_MENU_DEFAULT.collapsed).toBe(false);
	});

	it('shows the whole menu until it is collapsed, whatever the pointer does', () => {
		expect(sideMenuLook({ collapsed: false, hover: false }, false)).toBe('full');
		expect(sideMenuLook({ collapsed: false, hover: true }, true)).toBe('full');
	});

	it('shows icons while collapsed, and opens over the page only when hover is on', () => {
		expect(sideMenuLook({ collapsed: true, hover: false }, false)).toBe('icons');
		expect(sideMenuLook({ collapsed: true, hover: false }, true)).toBe('icons');
		expect(sideMenuLook({ collapsed: true, hover: true }, false)).toBe('icons');
		expect(sideMenuLook({ collapsed: true, hover: true }, true)).toBe('over');
	});
});
