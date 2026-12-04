import { describe, expect, it } from 'vitest';
import { admit, handleSocketText, isLoopback } from './hub.ts';
import { emptyRoom } from './queue.ts';
import { PROTOCOL_VERSION } from '../updates/version.ts';

const KEY = 'host-key-abc123';
const url = (query: string) => new URL(`http://localhost:8080/api/socket?v=${PROTOCOL_VERSION}&${query}`);

describe('who may join', () => {
	it('lets anyone join as a guest', () => {
		expect(admit(url('role=guest&name=Ana&device=abcdefgh12'), KEY)).toEqual({
			peer: { role: 'guest', name: 'Ana', deviceId: 'abcdefgh12' }
		});
	});

	it('needs the host key for the stage and admin screens', () => {
		expect(admit(url('role=admin'), KEY)).toEqual({ reject: 'host-key' });
		expect(admit(url('role=stage&key=wrong-key-xyz12'), KEY)).toEqual({ reject: 'host-key' });
		expect(admit(url(`role=admin&key=${KEY}`), KEY)).toEqual({ peer: { role: 'admin', name: undefined, deviceId: undefined } });
	});

	it('never accepts an empty host key', () => {
		expect(admit(url('role=admin&key='), '')).toEqual({ reject: 'host-key' });
	});

	it('tells a screen from another version to reload', () => {
		expect(admit(new URL('http://localhost/api/socket?v=0&role=guest'), KEY)).toEqual({ reject: 'reload' });
		expect(admit(new URL('http://localhost/api/socket?role=guest'), KEY)).toEqual({ reject: 'reload' });
	});

	it('drops a device id with odd characters', () => {
		const result = admit(url('role=guest&device=<script>'), KEY);
		expect('peer' in result && result.peer.deviceId).toBeUndefined();
	});
});

describe('socket messages', () => {
	it('broadcasts the new state with the server time', () => {
		const result = handleSocketText(emptyRoom('ABCD'), JSON.stringify({ type: 'next' }), { role: 'admin' }, {
			now: 42,
			newId: () => 'x',
			listeners: 3
		});
		expect(result.broadcast[0]).toMatchObject({ type: 'state', listeners: 3, serverTime: 42 });
	});

	it('answers only the sender when a guest tries a host action', () => {
		const result = handleSocketText(emptyRoom('ABCD'), JSON.stringify({ type: 'next' }), { role: 'guest' }, {
			now: 0,
			newId: () => 'x',
			listeners: 1
		});
		expect(result.broadcast).toEqual([]);
		expect(result.reply?.type).toBe('error');
	});
});


describe('telling Wi-Fi phones from relayed ones', () => {
	it('treats this computer as relayed and other addresses as the Wi-Fi', () => {
		expect(isLoopback('127.0.0.1')).toBe(true);
		expect(isLoopback('::1')).toBe(true);
		expect(isLoopback('::ffff:127.0.0.1')).toBe(true);
		expect(isLoopback(undefined)).toBe(true);
		expect(isLoopback('192.168.1.23')).toBe(false);
		expect(isLoopback('fe80::1')).toBe(false);
	});
});
