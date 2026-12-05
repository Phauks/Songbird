import { describe, expect, it } from 'vitest';
import { installOffer, pageAnswer, type InstallSituation } from './install.ts';

describe('installOffer', () => {
	const base: InstallSituation = { installable: true, standalone: false, dismissed: false, joined: true, canPrompt: false, ios: false };

	it("uses the browser's install box where there is one", () => {
		expect(installOffer({ ...base, canPrompt: true })).toBe('prompt');
	});

	it('shows Share steps on an iPhone', () => {
		expect(installOffer({ ...base, ios: true })).toBe('steps');
	});

	it('shows nothing in browsers with neither', () => {
		expect(installOffer(base)).toBe('none');
	});

	it('shows nothing where it cannot install, once installed, after Not now, or before joining', () => {
		for (const change of [{ installable: false }, { standalone: true }, { dismissed: true }, { joined: false }]) {
			expect(installOffer({ ...base, canPrompt: true, ios: true, ...change })).toBe('none');
		}
	});
});

describe('pageAnswer', () => {
	it('keeps the room page when it loads', () => {
		expect(pageAnswer({ status: 200, relayPage: false })).toBe('keep');
	});

	it('shows the relay room-code page as it is, so a closed night can take a new code', () => {
		expect(pageAnswer({ status: 200, relayPage: true })).toBe('pass');
		expect(pageAnswer({ status: 404, relayPage: true })).toBe('pass');
		expect(pageAnswer({ status: 429, relayPage: true })).toBe('pass');
		expect(pageAnswer({ status: 503, relayPage: true })).toBe('pass');
	});

	it("follows the relay's redirect from the app's start page to the host screen", () => {
		expect(pageAnswer({ status: 0, relayPage: false, redirect: true })).toBe('pass');
	});

	it('falls back to the saved page on any other error', () => {
		expect(pageAnswer({ status: 502, relayPage: false })).toBe('saved');
		expect(pageAnswer({ status: 404, relayPage: false })).toBe('saved');
	});
});
