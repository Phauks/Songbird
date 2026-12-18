/** The Vast.ai adapter against a stand-in for its API, without renting anything. */
import { describe, expect, test } from 'vitest';
import type { GpuOfferFilter, WorkerLaunch } from '../../src/lib/core/ports.ts';
import { rentRequest, rightsAllowDelete, startScript, VastRental, vastMachine, vastOffer } from '../src/vast.ts';

const launch: WorkerLaunch = {
	label: 'songbird-abc123abc123',
	image: 'vastai/base-image:cuda-12.8.1-auto',
	bundle: { url: 'https://github.com/Phauks/Songbird/releases/download/v0.2.0/songbird-worker-linux-x64.tgz', sha256: 'a'.repeat(64) },
	diskGb: 20,
	workerArgs: ['--max-seconds', '14700', '--idle-seconds', '1500'],
	link: { roomUrl: 'wss://relay.test/_relay/machine/ABCDEF', token: "t'oken" },
	hardStopSeconds: 15600
};

describe('Vast.ai adapter', () => {
	test('reads an offer the way Vast.ai sends it', () => {
		// Trimmed from a real RTX 3060 offer in Vast.ai's public offer search, 2026-12-04.
		const offer = vastOffer({
			id: 60561110,
			ask_contract_id: 60561110,
			gpu_name: 'RTX 3060',
			gpu_ram: 12288,
			dph_base: 0.0533,
			dph_total: 0.0556,
			storage_cost: 0.2,
			inet_up_cost: 0.0088,
			inet_down_cost: 0.0088,
			reliability2: 0.993,
			inet_down: 869,
			inet_up: 876,
			cuda_max_good: 12.4,
			geolocation: 'Quebec, CA',
			cpu_cores_effective: 6,
			cpu_ghz: 3.3
		});
		expect(offer).toMatchObject({ id: '60561110', gpu: 'RTX 3060', gpuRamGb: 12, dollarsPerHour: 0.0533, cuda: 12.4, place: 'Quebec, CA', cpuCores: 6, cpuGhz: 3.3, downMbps: 869, upMbps: 876 });
		expect(offer?.ramGb).toBeUndefined();
		// cpu_ram is the offer's share in MB (a live RTX 5090 offer at gpu_frac 0.25, 2026-12-12).
		expect(vastOffer({ id: 1, gpu_name: 'RTX 5090', cpu_ram: 32112 })?.ramGb).toBe(32.1);
		expect(vastOffer({ gpu_name: 'no id' })).toBeNull();
	});

	test("keeps the listing's hardware for the exported console, without its address", () => {
		// Field names and values from a live RTX 5090 offer in Vast.ai's offer search, 2026-12-05.
		const offer = vastOffer({
			id: 61197634,
			gpu_name: 'RTX 5090',
			gpu_ram: 32607,
			cpu_name: 'AMD EPYC 9755 128-Core Processor',
			cpu_cores_effective: 48,
			cpu_ram: 110647,
			disk_name: 'QEMU HARDDISK',
			disk_bw: 762,
			mobo_name: 'MS-S3371',
			pci_gen: 4,
			pcie_bw: 27.1,
			driver_version: '610.57.04',
			static_ip: false,
			public_ipaddr: '192.0.2.1',
			hostname: null,
			cpu_arch: ''
		});
		expect(offer?.specs).toEqual({
			gpu_name: 'RTX 5090',
			gpu_ram: 32607,
			cpu_name: 'AMD EPYC 9755 128-Core Processor',
			cpu_cores_effective: 48,
			cpu_ram: 110647,
			disk_name: 'QEMU HARDDISK',
			disk_bw: 762,
			mobo_name: 'MS-S3371',
			pci_gen: 4,
			pcie_bw: 27.1,
			driver_version: '610.57.04',
			static_ip: false
		});
	});

	test('reads a machine the way Vast.ai sends it', () => {
		const running = vastMachine({ actual_status: 'running', label: 'songbird-x' }, '7');
		expect(running).toMatchObject({ id: '7', state: 'running', label: 'songbird-x' });
		expect(vastMachine({ actual_status: 'loading' }, '7').state).toBe('starting');
		// Vast.ai: an instance that becomes exited, unknown or offline "will never reach running".
		for (const status of ['exited', 'unknown', 'offline']) expect(vastMachine({ actual_status: status }, '7').state).toBe('failed');
	});

	test('the start script deletes the machine when the worker ends and at the hard limit', () => {
		const script = startScript(launch);
		expect(script).toContain('(sleep 15600; gone)');
		expect(script.trim().endsWith('gone')).toBe(true);
		expect(script).toContain('$CONTAINER_API_KEY');
		expect(script).toContain('instances/$CONTAINER_ID/');
		// A delete that fails is asked again until Vast.ai takes it.
		expect(script).toMatch(/gone\(\) \{ while ! curl -fsS -m 30 -X DELETE .*; do sleep 30; done; \}/);
		expect(script).toContain(`get '${launch.bundle.url}' $D/bundle.tgz`);
		expect(script).toContain('-r $((i*p))-$((i*p+p-1))');
		expect(script).toContain(`'${'a'.repeat(64)}  /tmp/songbird/bundle.tgz' | sha256sum -c -`);
		expect(script).toContain('/opt/songbird/songbird-processor install --models-dir $D/models');
		expect(script).toContain('/opt/songbird/songbird-processor gpu-worker');
		expect(script).toContain("'--max-seconds' '14700'");
		// Vast.ai cuts onstart at 4048 characters.
		expect(script.length).toBeLessThan(4048);
	});

	test('the start script installs the host-chosen six-part model, or the worker default', () => {
		const script = startScript({ ...launch, partsModel: 'bs-roformer-sw' });
		expect(script).toContain("install --models-dir $D/models --model 'bs-roformer-sw' >$D/install.log");
		expect(script.length).toBeLessThan(4048);
		expect(startScript(launch)).toContain('install --models-dir $D/models >$D/install.log');
	});

	test('a machine of a room in the browser says hello and reports its steps to the room', () => {
		const script = startScript(launch);
		const lines = script.split('\n');
		// Hello comes before the download, with what nvidia-smi sees.
		const hello = lines.findIndex((line) => line.startsWith('say "hello'));
		expect(hello).toBeGreaterThan(0);
		expect(lines.findIndex((line) => line.includes('get \''))).toBeGreaterThan(hello);
		expect(script).toContain('nvidia-smi --query-gpu=name,memory.total,memory.used,utilization.gpu --format=csv,noheader,nounits');
		// The machine as it sees itself, in the same hello, before the download.
		for (const name of ['cpu', 'cores', 'ram', 'driver', 'cuda', 'disk', 'kernel', 'os']) {
			const line = lines.findIndex((l) => l.startsWith(`sys ${name} $(`));
			expect(line).toBeGreaterThan(hello);
			expect(line).toBeLessThan(lines.findIndex((l) => l.includes("get '")));
		}
		expect(script).toContain('sed \'s#^ws#http#\'');
		for (const step of ['bundle', 'tools', 'models', 'worker']) expect(script).toContain(`say "step ${step}`);
		expect(script.length).toBeLessThan(4048);
	});

	test('the room address and token reach the machine as environment values, with no port open', () => {
		const body = rentRequest(launch);
		expect(body.env).toEqual({ SONGBIRD_ROOM_URL: launch.link.roomUrl, SONGBIRD_ROOM_TOKEN: "t'oken" });
		expect(body).toMatchObject({ image: launch.image, label: launch.label, disk: 20, runtype: 'ssh_proxy' });
		// The token is never in the start script itself.
		expect(String(body.onstart)).not.toContain("t'oken");
	});

	test('talks to the API with the key and reads its answers', async () => {
		const calls: { url: string; method: string; auth: string | null; body: unknown }[] = [];
		const fake = async (url: string, init?: RequestInit) => {
			const headers = new Headers(init?.headers);
			calls.push({ url, method: init?.method ?? 'GET', auth: headers.get('authorization'), body: init?.body ? JSON.parse(String(init.body)) : null });
			if (url.endsWith('/bundles/')) return Response.json({ offers: [{ id: 1, gpu_name: 'RTX 3060', gpu_ram: 12288, dph_base: 0.05 }] });
			if (url.includes('/asks/1/')) return Response.json({ success: true, new_contract: 99 });
			if (url.includes('/v1/instances/?')) return Response.json({ instances: [{ id: 99, label: 'songbird-abc' }, { id: 5, label: 'someone-else' }] });
			if (url.endsWith('/instances/99/') && init?.method === 'DELETE') return Response.json({ success: true });
			if (url.endsWith('/instances/99/')) return Response.json({ instances: { actual_status: 'running' } });
			if (url.endsWith('/instances/98/')) return Response.json({ instances: null });
			return new Response('nope', { status: 404 });
		};
		const vast = new VastRental('secret-key', fake, 'https://vast.test/api/v0');
		const filter: GpuOfferFilter = {
			maxDollarsPerHour: 0.25,
			minGpuRamGb: 8,
			minReliability: 0.97,
			minMbps: 100,
			minCuda: 12.9,
			diskGb: 20,
			gpus: ['RTX 4090'],
			minCpuCores: 4
		};
		const offers = await vast.offers(filter);
		expect(offers[0].id).toBe('1');
		expect(calls[0].body).toMatchObject({
			gpu_ram: { gte: 8192 },
			cuda_max_good: { gte: 12.9 },
			dph_total: { lte: 0.25 },
			gpu_name: { in: ['RTX 4090'] },
			cpu_cores_effective: { gte: 4 },
			type: 'ondemand'
		});
		const machine = await vast.start(offers[0], launch);
		expect(machine).toMatchObject({ id: '99', state: 'starting' });
		expect((await vast.list('songbird-')).map((m) => m.id)).toEqual(['99']);
		expect((await vast.status('99')).state).toBe('running');
		// Deleted, by the start script or by hand: gone, not starting.
		expect((await vast.status('98')).state).toBe('stopped');
		expect(calls.find((c) => c.url.includes('/instances/?'))?.url).toContain('/api/v1/instances/?');
		await vast.stop('99');
		expect(calls.every((c) => c.auth === 'Bearer secret-key')).toBe(true);
		expect(calls.at(-1)?.method).toBe('DELETE');
		await expect(new VastRental('k', async () => Response.json({ success: false, msg: 'no credit' }, { status: 402 })).offers(filter)).rejects.toThrow(
			'no credit'
		);
	});

	test('signs in: whose account the key opens, its credit, and whether it may delete itself', async () => {
		const calls: { url: string; method: string }[] = [];
		// Shaped like Vast.ai's real answer for a full-access key on 2026-12-04 (trimmed; values made up).
		const full = { api: { misc: {}, user_read: {}, user_write: {}, billing_read: {}, instance_read: {}, instance_write: {} } };
		const answer = (rights: unknown, status = 200) => async (url: string, init?: RequestInit) => {
			calls.push({ url, method: init?.method ?? 'GET' });
			if (status !== 200) return Response.json({ success: false, msg: 'bad key' }, { status });
			if (url.endsWith('/users/current'))
				return Response.json({ id: 1, key_id: 42, email: 'trevor@example.com', api_key: 'not-for-us', balance: 0, credit: 5, rights });
			if (url.endsWith('/auth/apikeys/42') && init?.method === 'DELETE') return Response.json({ success: true });
			return new Response('nope', { status: 404 });
		};
		const base = 'https://vast.test/api/v0';
		const account = await new VastRental('k', answer(full), base).account();
		expect(account).toEqual({ email: 'trevor@example.com', balance: 5, canDeleteKey: true });
		expect(JSON.stringify(account)).not.toContain('not-for-us');
		const scoped = { api: { instance_read: {}, instance_write: {}, user_read: {} } };
		expect((await new VastRental('k', answer(scoped), base).account())?.canDeleteKey).toBe(false);
		expect((await new VastRental('k', answer(undefined), base).account())?.canDeleteKey).toBe(false);
		// The key list is never read: it carries key fields.
		expect(calls.some((c) => c.url.endsWith('/auth/apikeys'))).toBe(false);
		// A refused key is not an error: it is no account.
		expect(await new VastRental('k', answer(null, 401), base).account()).toBeNull();
		expect(await new VastRental('k', answer(null, 403), base).account()).toBeNull();
		await expect(new VastRental('k', answer(null, 500), base).account()).rejects.toThrow('500');
		calls.length = 0;
		await new VastRental('k', answer(full), base).deleteKey();
		expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${base}/users/current`, `DELETE ${base}/auth/apikeys/42`]);
	});

	test('reads key rights the way Vast.ai sends them', () => {
		expect(rightsAllowDelete({ api: { user_write: {} } })).toBe(true);
		expect(rightsAllowDelete(JSON.stringify({ api: { user_write: {} } }))).toBe(true);
		expect(rightsAllowDelete({ api: { instance_write: {}, user_read: {} } })).toBe(false);
		expect(rightsAllowDelete(null)).toBe(false);
		expect(rightsAllowDelete(undefined)).toBe(false);
		expect(rightsAllowDelete({})).toBe(false);
	});
});
