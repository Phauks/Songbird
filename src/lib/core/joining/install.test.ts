import { describe, expect, it } from 'vitest';
import { hostName, installOffer, isFixedAddress, onFixedAddress, pageAnswer, type InstallSituation } from './install.ts';

describe('hostName', () => {
	it('drops the port, case and a trailing dot', () => {
		expect(hostName('Sing.Example.com:443')).toBe('sing.example.com');
		expect(hostName('sing.example.com.')).toBe('sing.example.com');
		expect(hostName('192.168.1.20:8080')).toBe('192.168.1.20');
		expect(hostName('[::1]:8080')).toBe('[::1]');
		expect(hostName(null)).toBe('');
	});
});

describe('onFixedAddress', () => {
	const fixed = 'sing.example.com';

	it('is never on when no named tunnel is set up', () => {
		expect(onFixedAddress({ host: 'sing.example.com', viaTunnel: true }, null, false)).toBe(false);
		expect(onFixedAddress({ host: 'abc.trycloudflare.com', viaTunnel: true }, null, false)).toBe(false);
	});

	it('is on for the named hostname, from Host or X-Forwarded-Host', () => {
		expect(onFixedAddress({ host: 'sing.example.com', viaTunnel: true }, fixed, true)).toBe(true);
		expect(onFixedAddress({ host: 'localhost:8080', forwardedHost: 'SING.example.com', viaTunnel: true }, fixed, true)).toBe(true);
	});

	it('is on for a tunnel request with a rewritten Host while the named tunnel is the open one', () => {
		expect(onFixedAddress({ host: 'localhost:8080', viaTunnel: true }, fixed, true)).toBe(true);
	});

	it('is off for a Quick Tunnel, even with a named tunnel set up', () => {
		expect(onFixedAddress({ host: 'random-words.trycloudflare.com', viaTunnel: true }, fixed, false)).toBe(false);
		expect(onFixedAddress({ host: 'localhost:8080', viaTunnel: true }, fixed, false)).toBe(false);
	});

	it('is off on the Wi-Fi address and on the host computer', () => {
		expect(onFixedAddress({ host: '192.168.1.20:8080', viaTunnel: false }, fixed, true)).toBe(false);
		expect(onFixedAddress({ host: 'localhost:8080', viaTunnel: false }, fixed, true)).toBe(false);
	});
});

describe('isFixedAddress', () => {
	it('matches only the named hostname over https', () => {
		expect(isFixedAddress('https://sing.example.com', 'sing.example.com')).toBe(true);
		expect(isFixedAddress('https://random-words.trycloudflare.com', 'sing.example.com')).toBe(false);
		expect(isFixedAddress('http://sing.example.com', 'sing.example.com')).toBe(false);
		expect(isFixedAddress(null, 'sing.example.com')).toBe(false);
		expect(isFixedAddress('https://sing.example.com', null)).toBe(false);
		expect(isFixedAddress('not a url', 'sing.example.com')).toBe(false);
	});
});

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

	it('shows nothing off the fixed address, once installed, after Not now, or before joining', () => {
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

	it('falls back to the saved page on any other error', () => {
		expect(pageAnswer({ status: 502, relayPage: false })).toBe('saved');
		expect(pageAnswer({ status: 404, relayPage: false })).toBe('saved');
	});
});
