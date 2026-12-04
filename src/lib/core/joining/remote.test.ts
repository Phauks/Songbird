import { describe, expect, it } from 'vitest';
import type { RemoteAccess } from '../ports.ts';
import { firstThatOpens, parseTunnelSettings } from './remote.ts';

const TOKEN = 'eyJhIjoiMTIzNDU2Nzg5MCIsInQiOiJhYmNkZWYiLCJzIjoiWFlaIn0=';

describe('named tunnel settings', () => {
	it('accept a hostname and token, trimming an address down to the hostname', () => {
		expect(parseTunnelSettings({ hostname: ' https://Sing.Example.com/ ', token: ` ${TOKEN}\n` })).toEqual({
			hostname: 'sing.example.com',
			token: TOKEN
		});
	});

	it('are ignored when incomplete or odd', () => {
		expect(parseTunnelSettings(null)).toBeNull();
		expect(parseTunnelSettings({ hostname: 'sing.example.com' })).toBeNull();
		expect(parseTunnelSettings({ hostname: 'localhost', token: TOKEN })).toBeNull();
		expect(parseTunnelSettings({ hostname: 'sing.example.com', token: 'short' })).toBeNull();
		expect(parseTunnelSettings({ hostname: 'sing.example.com', token: `${TOKEN} rm -rf` })).toBeNull();
	});
});

function fake(id: string, result: string | Error): RemoteAccess & { closed: number } {
	let url: string | null = null;
	return {
		id,
		name: id,
		closed: 0,
		current: () => url,
		async open() {
			if (result instanceof Error) throw result;
			url = result;
			return { publicUrl: result };
		},
		async close() {
			url = null;
			this.closed++;
		}
	};
}

describe('sharing the room from anywhere', () => {
	it('uses the named tunnel when it opens', async () => {
		const named = fake('named', 'https://sing.example.com');
		const quick = fake('quick', 'https://abc.trycloudflare.com');
		const remote = firstThatOpens([named, quick]);
		expect(await remote.open('http://localhost:8080')).toEqual({ publicUrl: 'https://sing.example.com' });
		expect(remote.current()).toBe('https://sing.example.com');
		await remote.close();
		expect(named.closed).toBe(1);
		expect(remote.current()).toBeNull();
	});

	it('falls back to the Quick Tunnel and says why', async () => {
		const skipped: string[] = [];
		const remote = firstThatOpens(
			[fake('named', new Error('token refused')), fake('quick', 'https://abc.trycloudflare.com')],
			(option, error) => skipped.push(`${option.id}: ${(error as Error).message}`)
		);
		expect(await remote.open('http://localhost:8080')).toEqual({ publicUrl: 'https://abc.trycloudflare.com' });
		expect(skipped).toEqual(['named: token refused']);
	});

	it('reports the last failure when nothing opens', async () => {
		const remote = firstThatOpens([fake('named', new Error('a')), fake('quick', new Error('offline'))]);
		await expect(remote.open('http://localhost:8080')).rejects.toThrow('offline');
		expect(remote.current()).toBeNull();
	});
});

describe("sharing the room in the host's order", () => {
	it('reads the order again on every open', async () => {
		const named = fake('named', 'https://sing.example.com');
		const quick = fake('quick', 'https://abc.trycloudflare.com');
		let order = [named, quick];
		const remote = firstThatOpens(() => order);
		expect(await remote.open('http://localhost:8080')).toEqual({ publicUrl: 'https://sing.example.com' });
		await remote.close();
		order = [quick];
		expect(await remote.open('http://localhost:8080')).toEqual({ publicUrl: 'https://abc.trycloudflare.com' });
		expect(remote.name).toBe('quick');
	});

	it('says so when every way is switched off', async () => {
		await expect(firstThatOpens(() => []).open('http://localhost:8080')).rejects.toThrow('switched off');
	});
});
