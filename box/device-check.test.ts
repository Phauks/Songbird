/**
 * Device check on the room server with a stand-in device: runs, stop, saving and the screen's own
 * results. Run with `bun test box`.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeviceCheck } from '../src/lib/core/checks/device-check.ts';
import { hardwareCheck } from '../src/lib/core/checks/hardware.ts';
import { vocalRemovalCheck } from '../src/lib/core/checks/prep-steps.ts';
import type { DeviceProbe } from '../src/lib/core/ports.ts';
import { DeviceCheckApi } from './device-check-api.ts';
import { pickGpu } from './device-probe.ts';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const probe: DeviceProbe = {
	hardware: async () => ({ cpu: 'Test CPU', cores: 4, memoryBytes: 8e9, system: 'Linux' }),
	setup: async () => ({}),
	stepState: async () => 'ready',
	timeStep: async () => ({ clipSeconds: 16, workSeconds: 16, startSeconds: 10 })
};

function api(checks: readonly DeviceCheck[] = [hardwareCheck, vocalRemovalCheck], onSpeed?: (f: number) => void) {
	const dataDir = mkdtempSync(join(tmpdir(), 'songbird-dc-'));
	dirs.push(dataDir);
	return { dataDir, api: new DeviceCheckApi({ dataDir, platform: 'desktop', probe, checks, isHost: () => true, onSpeed }) };
}

async function finished(a: DeviceCheckApi) {
	for (let i = 0; i < 100 && a.status().running; i++) await Bun.sleep(5);
}

describe('device check api', () => {
	test('runs the checks, saves them and gives song prep its speed', async () => {
		let speed = 0;
		const { dataDir, api: a } = api(undefined, (f) => (speed = f));
		expect(a.start('quick')).toBe(true);
		expect(a.start('quick')).toBe(false);
		await finished(a);
		expect(a.status().results.map((r) => [r.id, r.verdict])).toEqual([
			['hardware', 'ready'],
			['vocal-removal', 'slow']
		]);
		expect(speed).toBeCloseTo((10 + 240) / 240);
		const saved = JSON.parse(readFileSync(join(dataDir, 'device-check.json'), 'utf8'));
		expect(saved).toHaveLength(2);
		// A new server reads them back.
		const again = new DeviceCheckApi({ dataDir, platform: 'desktop', probe, checks: [hardwareCheck], isHost: () => true });
		expect(again.status().results).toHaveLength(2);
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
		await post({ results: [{ id: 'stage-visuals', verdict: 'slow', facts: [{ code: 'fps', value: 38, unit: 'fps' }], at: 1 }, { id: 'vocal-removal', verdict: 'ready', facts: [], at: 1 }] });
		expect(a.status().results.map((r) => r.id)).toEqual(['stage-visuals']);
		const guest = new DeviceCheckApi({ dataDir: tmpdir(), platform: 'box', probe, checks: [], isHost: () => false });
		const answer = await guest.handle(new Request('http://x/api/device-check'), new URL('http://x/api/device-check'));
		expect(answer?.status).toBe(403);
	});

	test('reads the graphics chip from audio.cpp', () => {
		expect(pickGpu({ devices: [{ type: 'cpu', backend: 'cpu', description: 'Xeon' }, { type: 'gpu', backend: 'vulkan', description: 'Intel Iris Xe' }] })).toEqual({ gpu: 'Intel Iris Xe', gpuBackend: 'vulkan' });
		expect(pickGpu({ devices: [{ type: 'cpu', backend: 'cpu', description: 'Xeon' }] })).toEqual({ gpuBackend: 'cpu' });
		expect(pickGpu('junk')).toEqual({});
	});
});
