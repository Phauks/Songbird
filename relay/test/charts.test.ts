import { describe, expect, it } from 'vitest';
import type { ListenStats, SongCharts } from '../../src/lib/core/ports.ts';
import { chartResponse, listensResponse } from '../src/charts.ts';

const song = { id: 'deezer:1', title: 'One', artist: 'A', duration: 200, colors: ['#000', '#fff'] as const };
const charts = (down = false): SongCharts => ({
	chart: (id) => (down ? Promise.reject(new Error('offline')) : Promise.resolve(id === 'US' ? { id, songs: [song] } : null))
});
const url = (path: string) => new URL(`https://songbird.example${path}`);

describe('chart answers', () => {
	it('gives a known chart, 404 for others and 502 when Deezer is down', async () => {
		const ok = await chartResponse(url('/api/browse/chart?id=US'), charts());
		expect(ok.status).toBe(200);
		expect(await ok.json()).toMatchObject({ id: 'US', songs: [{ title: 'One' }] });
		expect((await chartResponse(url('/api/browse/chart?id=XX'), charts())).status).toBe(404);
		expect((await chartResponse(url('/api/browse/chart?id=US'), charts(true))).status).toBe(502);
	});
});

describe('listen answers', () => {
	it('passes the song on and gives null counts when there are none', async () => {
		const asked: unknown[] = [];
		const stats: ListenStats = { find: (s) => (asked.push(s), Promise.resolve(s.isrc ? { listens: 5, listeners: 2 } : null)) };
		expect(await (await listensResponse(url('/api/browse/listens?isrc=SEAYD7601020&title=Dancing%20Queen&artist=ABBA'), stats)).json()).toEqual({
			listens: { listens: 5, listeners: 2 }
		});
		expect(await (await listensResponse(url('/api/browse/listens?title=X&artist=Y'), stats)).json()).toEqual({ listens: null });
		expect(asked[0]).toEqual({ isrc: 'SEAYD7601020', title: 'Dancing Queen', artist: 'ABBA' });
	});

	it('answers 502 when ListenBrainz is down', async () => {
		const stats: ListenStats = { find: () => Promise.reject(new Error('down')) };
		expect((await listensResponse(url('/api/browse/listens?title=X&artist=Y'), stats)).status).toBe(502);
	});
});
