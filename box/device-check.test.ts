/**
 * Device check on the room server with a stand-in device: runs, stop, saving, the screen's own
 * results and the rented GPU account as a check sees it. Run with `bun test box`.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeviceCheck } from '../src/lib/core/checks/device-check.ts';
import { hardwareCheck } from '../src/lib/core/checks/hardware.ts';
import { gpuWorkerCheck } from '../src/lib/core/checks/setup-checks.ts';
import type { DeviceProbe } from '../src/lib/core/ports.ts';
import { DEFAULT_RENTED_GPU_SETTINGS, type RentedGpuStatus } from '../src/lib/core/prep/rented-gpu.ts';
import { DeviceCheckApi } from './device-check-api.ts';
import { BoxDeviceProbe, rentalInfo } from './device-probe.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const probe: DeviceProbe = {
	hardware: async () => ({ cpu: 'Test CPU', cores: 4, memoryBytes: 8e9, system: 'Linux' }),
	setup: async () => ({}),
	gpuOffers: async () => [],
	gpuWorkerPublished: async () => false
};

function api(checks: readonly DeviceCheck[] = [hardwareCheck, gpuWorkerCheck]) {
	const dataDir = mkdtempSync(join(tmpdir(), 'songbird-dc-'));
	dirs.push(dataDir);
	return { dataDir, api: new DeviceCheckApi({ dataDir, platform: 'desktop', probe, checks, isHost: () => true }) };
}

async function finished(a: DeviceCheckApi) {
	for (let i = 0; i < 100 && a.status().running; i++) await Bun.sleep(5);
}

const status = (change: Partial<RentedGpuStatus>): RentedGpuStatus => ({
	settings: DEFAULT_RENTED_GPU_SETTINGS,
	providers: [{ id: 'vast', name: 'Vast.ai', keyPage: 'https://cloud.vast.ai/manage-keys/' }],
	keySaved: false,
	phase: 'none',
	spentTonight: 0,
	...change
});

describe('device check api', () => {
	test('runs the checks and saves them', async () => {
		const { dataDir, api: a } = api();
		expect(a.start('quick')).toBe(true);
		expect(a.start('quick')).toBe(false);
		await finished(a);
		expect(a.status().results.map((r) => [r.id, r.verdict])).toEqual([
			['hardware', 'ready'],
			['gpu-worker', 'failed']
		]);
		const saved = JSON.parse(readFileSync(join(dataDir, 'device-check.json'), 'utf8'));
		expect(saved).toHaveLength(2);
		const again = new DeviceCheckApi({ dataDir, platform: 'desktop', probe, checks: [hardwareCheck, gpuWorkerCheck], isHost: () => true });
		expect(again.status().results).toHaveLength(2);
	});

	test('drops saved results of checks this version no longer has', () => {
		const dataDir = mkdtempSync(join(tmpdir(), 'songbird-dc-'));
		dirs.push(dataDir);
		writeFileSync(
			join(dataDir, 'device-check.json'),
			JSON.stringify([
				{ id: 'vocal-removal', verdict: 'slow', facts: [], at: 1 },
				{ id: 'hardware', verdict: 'ready', facts: [], at: 1 },
				{ id: 'stage-visuals', verdict: 'ready', facts: [], at: 1 }
			])
		);
		const a = new DeviceCheckApi({ dataDir, platform: 'desktop', probe, checks: [hardwareCheck], isHost: () => true });
		expect(a.status().results.map((r) => r.id)).toEqual(['hardware', 'stage-visuals']);
	});

	test('a stop ends the rest as stopped', async () => {
		const slow: DeviceCheck = { id: 'slow-one', area: 'stage', cost: 'quick', runsOn: ['desktop'], run: () => Bun.sleep(30).then(() => ({ verdict: 'ready', facts: [] })) };
		const { api: a } = api([slow, hardwareCheck]);
		a.start('quick');
		a.stop();
		await finished(a);
		expect(a.status().results.find((r) => r.id === 'hardware')?.facts).toEqual([{ code: 'stopped', value: true }]);
	});

	test('keeps only the screen checks the page sends, and answers the host only', async () => {
		const { api: a } = api();
		const post = (body: unknown) => a.handle(new Request('http://x/api/device-check/screen', { method: 'POST', body: JSON.stringify(body) }), new URL('http://x/api/device-check/screen'));
		await post({ results: [{ id: 'stage-visuals', verdict: 'slow', facts: [{ code: 'fps', value: 38, unit: 'fps' }], at: 1 }, { id: 'gpu-worker', verdict: 'ready', facts: [], at: 1 }] });
		expect(a.status().results.map((r) => r.id)).toEqual(['stage-visuals']);
		const guest = new DeviceCheckApi({ dataDir: tmpdir(), platform: 'box', probe, checks: [], isHost: () => false });
		const answer = await guest.handle(new Request('http://x/api/device-check'), new URL('http://x/api/device-check'));
		expect(answer?.status).toBe(403);
	});
});

describe('box probe', () => {
	test('the rented GPU account as a check sees it', () => {
		expect(rentalInfo(status({}))).toEqual({ provider: 'Vast.ai', key: 'none' });
		expect(rentalInfo(status({ keySaved: true, account: { balance: 4.5, canDeleteKey: false, checkedAt: 1 } }))).toEqual({ provider: 'Vast.ai', key: 'kept', balance: 4.5 });
		expect(rentalInfo(status({ keySaved: true, problem: { code: 'key-refused', at: 1 } }))).toEqual({ provider: 'Vast.ai', key: 'refused' });
	});

	test('offers come with storage in the hourly price; the worker is looked up without renting', async () => {
		const asked: string[] = [];
		const p = new BoxDeviceProbe({
			dataDir: tmpdir(),
			relay: 'https://relay.example',
			gpu: {
				status: () => status({}),
				preview: async () => [
					{ id: '1', gpu: 'RTX 3060', gpuRamGb: 12, dollarsPerHour: 0.06, storageDollarsPerGbMonth: 0, downloadDollarsPerGb: 0, uploadDollarsPerGb: 0, reliability: 0.99, downMbps: 500, upMbps: 500, cuda: 12.4, place: 'Quebec, CA' }
				]
			},
			fetch: (async (url: string | URL | Request) => {
				asked.push(String(url));
				return new Response('', { status: 404 });
			}) as typeof fetch
		});
		const saved = process.env.SONGBIRD_GPU_BUNDLE_URL;
		delete process.env.SONGBIRD_GPU_BUNDLE_URL;
		try {
			expect(await p.gpuOffers()).toEqual([{ gpu: 'RTX 3060', dollarsPerHour: 0.06 }]);
			expect(await p.gpuWorkerPublished()).toBe(false);
			expect(asked[0]).toContain('/releases/download/');
			expect((await p.setup()).relay).toBe('unreachable');
		} finally {
			if (saved !== undefined) process.env.SONGBIRD_GPU_BUNDLE_URL = saved;
		}
	});
});
