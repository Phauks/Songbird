import { describe, expect, it } from 'vitest';
import { admit, handleSocketText } from './hub.ts';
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

	it('refuses a guest without a device id, whom the host could not see or remove', () => {
		expect(admit(url('role=guest&name=Ana'), KEY)).toEqual({ reject: 'device' });
		expect(admit(url('role=guest&name=Ana&device=short'), KEY)).toEqual({ reject: 'device' });
	});

	it('needs the host key for the stage and admin screens', () => {
		expect(admit(url('role=admin'), KEY)).toEqual({ reject: 'host-key' });
		expect(admit(url('role=stage&key=wrong-key-xyz12'), KEY)).toEqual({ reject: 'host-key' });
		expect(admit(url(`role=admin&key=${KEY}`), KEY)).toEqual({ peer: { role: 'admin', name: undefined, deviceId: undefined } });
	});

	it('can check the key with a function, for rooms that keep only its hash', () => {
		const check = (given: string) => given === KEY;
		expect(admit(url(`role=stage&key=${KEY}`), check)).toEqual({ peer: { role: 'stage', name: undefined, deviceId: undefined } });
		expect(admit(url('role=stage&key=nope'), check)).toEqual({ reject: 'host-key' });
	});

	it('lets a screen key open the Soundstage and nothing else', () => {
		const screen = (given: string) => given === 'screen-key-xyz';
		expect(admit(url('role=stage&key=screen-key-xyz'), KEY, screen)).toEqual({ peer: { role: 'stage', name: undefined, deviceId: undefined } });
		expect(admit(url('role=admin&key=screen-key-xyz'), KEY, screen)).toEqual({ reject: 'host-key' });
		expect(admit(url('role=stage&key='), KEY, () => true)).toEqual({ reject: 'host-key' });
		expect(admit(url('role=stage&key=screen-key-xyz'), KEY)).toEqual({ reject: 'host-key' });
	});

	it('keeps the sound output id of a Soundstage or host screen, never a phone', () => {
		expect(admit(url(`role=stage&key=${KEY}&out=tab-12345678`), KEY)).toEqual({ peer: { role: 'stage', name: undefined, deviceId: undefined, output: 'tab-12345678' } });
		expect(admit(url(`role=admin&key=${KEY}&out=tab-12345678`), KEY)).toMatchObject({ peer: { output: 'tab-12345678' } });
		expect(admit(url(`role=admin&key=${KEY}&out=bad id`), KEY)).toEqual({ peer: { role: 'admin', name: undefined, deviceId: undefined } });
		expect(admit(url('role=guest&device=abcdefgh12&out=tab-12345678'), KEY)).toEqual({ peer: { role: 'guest', name: undefined, deviceId: 'abcdefgh12' } });
	});

	it('never accepts an empty host key', () => {
		expect(admit(url('role=admin&key='), '')).toEqual({ reject: 'host-key' });
	});

	it('tells a screen from another version to reload', () => {
		expect(admit(new URL('http://localhost/api/socket?v=0&role=guest'), KEY)).toEqual({ reject: 'reload' });
		expect(admit(new URL('http://localhost/api/socket?role=guest'), KEY)).toEqual({ reject: 'reload' });
	});

	it('refuses a device id with odd characters', () => {
		expect(admit(url('role=guest&device=<script>'), KEY)).toEqual({ reject: 'device' });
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

