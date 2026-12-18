import { describe, expect, it } from 'vitest';
import { RoomMachines, roomMachineLabel, type HostGpu, type MachinesOptions } from '../src/machines.ts';
import type { GpuProvider } from '../src/gpu-providers.ts';
import type { GpuOffer, GpuRental, RentedMachine, WorkerLaunch } from '../../src/lib/core/ports.ts';
import { DEFAULT_RENTED_GPU_SETTINGS } from '../../src/lib/core/prep/rented-gpu.ts';
import { emptyHistory, type GpuHistory } from '../../src/lib/core/prep/gpu-history.ts';
import { WORKER_PROFILE } from '../../src/lib/core/prep/worker-profile.ts';
import type { WorkerApi } from '../src/machine-link.ts';

function memory() {
	const data = new Map<string, unknown>();
	return {
		data,
		get: async <T>(key: string) => structuredClone(data.get(key)) as T | undefined,
		put: async <T>(key: string, value: T) => void data.set(key, structuredClone(value))
	};
}

const offer = (id: string): GpuOffer => ({
	id,
	gpu: 'RTX 3060',
	gpuRamGb: 12,
	dollarsPerHour: 0.1,
	storageDollarsPerGbMonth: 0.1,
	downloadDollarsPerGb: 0.001,
	uploadDollarsPerGb: 0.001,
	reliability: 0.99,
	downMbps: 800,
	upMbps: 800,
	cuda: 12.8,
	place: 'Texas, US',
	cpuCores: 8,
	machineId: `m${id}`,
	hostId: `h${id}`
});

/** A provider with a few offers; machines start "running" and are deleted on stop. */
function fakeProvider() {
	const launches: WorkerLaunch[] = [];
	const machines = new Map<string, RentedMachine>();
	const stopped: string[] = [];
	const rental: GpuRental = {
		id: 'vast',
		name: 'Fake',
		offers: async () => ['1', '2', '3', '4', '5'].map(offer),
		start: async (o, launch) => {
			launches.push(launch);
			const machine: RentedMachine = { id: `i${o.id}`, label: launch.label, state: 'running' };
			machines.set(machine.id, machine);
			return machine;
		},
		status: async (id) => machines.get(id) ?? { id, label: '', state: 'stopped' },
		stop: async (id) => {
			stopped.push(id);
			machines.delete(id);
		},
		list: async (prefix) => [...machines.values()].filter((m) => m.label.startsWith(prefix)),
		account: async () => ({ canDeleteKey: false }),
		deleteKey: async () => undefined
	};
	const provider: GpuProvider = { id: 'vast', name: 'Fake', keyPage: 'https://example.com', creditPage: 'https://example.com/credit', create: () => rental };
	return { provider, launches, machines, stopped };
}

/** Workers that answer once "connected", ready or not. */
function fakeWorkers() {
	const connected = new Set<string>();
	const ready = new Map<string, string>();
	const worker = (id: string): WorkerApi & { connected: boolean } => ({
		get connected() {
			return connected.has(id);
		},
		health: async () => ({ ready: ready.get(id) ?? 'pending', checks: { engine: ready.get(id) === 'failed' ? 'failed: no GPU' : 'ok' } }),
		jobs: async () => ({ version: 1, songsAtOnce: 2, downloadsAtOnce: 3, jobs: [] }),
		submit: async (spec) => ({ id: spec.id }),
		remove: async () => ({}),
		search: async () => ({ found: [] }),
		file: async () => {
			throw new Error('not used');
		},
		facts: async () => ({ content: '{"facts":[]}', model: 'test', seconds: 1 })
	});
	return { connected, ready, worker };
}

function setup(host: Partial<HostGpu> = {}) {
	let now = 1_000_000;
	const storage = memory();
	const gpu = fakeProvider();
	const workers = fakeWorkers();
	let history: GpuHistory = emptyHistory();
	const hostGpu: HostGpu = { settings: { ...DEFAULT_RENTED_GPU_SETTINGS }, key: 'good-key', refused: false, ...host };
	let tokens = 0;
	const options: MachinesOptions = {
		storage,
		host: async () => hostGpu,
		history: async () => history,
		saveHistory: async (change) => void (history = change(history)),
		worker: workers.worker,
		roomUrl: 'wss://relay.test/_relay/machine/ABCDEF',
		label: roomMachineLabel('0123456789abcdef', 'ABCDEF'),
		newToken: async () => ({ token: `token-${++tokens}`, hash: `hash-${tokens}` }),
		providers: [gpu.provider],
		now: () => now,
		resolveBundle: async (urls) => ({ url: urls[0], sha256: 'a'.repeat(64) }),
		waitStepMs: 1
	};
	const machines = new RoomMachines(options);
	return { machines, gpu, workers, storage, hostGpu, options, advance: (ms: number) => (now += ms), history: () => history };
}

describe("the night's rented machines", () => {
	it('rents a race of machines that connect out to the room, and keeps the first ready one', async () => {
		const t = setup();
		await t.machines.start();
		expect(t.gpu.launches).toHaveLength(3);
		// Each machine gets the room's address and a token of its own.
		expect(t.gpu.launches.map((l) => l.link)).toEqual([
			{ roomUrl: 'wss://relay.test/_relay/machine/ABCDEF', token: 'token-1' },
			{ roomUrl: 'wss://relay.test/_relay/machine/ABCDEF', token: 'token-2' },
			{ roomUrl: 'wss://relay.test/_relay/machine/ABCDEF', token: 'token-3' }
		]);
		expect(t.gpu.launches[0].label).toBe('songbird-0123456789ab-ABCDEF');
		expect(await t.machines.machineForToken('hash-2')).toBe('i2');
		expect(await t.machines.machineForToken('nope')).toBeNull();
		expect((await t.machines.status()).phase).toBe('starting');

		// Connected but still loading: nothing changes.
		t.workers.connected.add('i2');
		await t.machines.tick();
		expect((await t.machines.status()).phase).toBe('starting');

		t.workers.ready.set('i2', 'ready');
		await t.machines.tick();
		const status = await t.machines.status();
		expect(status.phase).toBe('ready');
		expect(t.gpu.stopped.sort()).toEqual(['i1', 'i3']);
		expect(await t.machines.machineForToken('hash-1')).toBeNull();
		expect(t.history().machines['m2']).toBeDefined();

		const route = await t.machines.worker();
		expect(route).toMatchObject({ place: 'rented', machine: 'i2' });
	});

	it("rents no more machines at once than the host's setting, even past the extra time", async () => {
		const t = setup({ settings: { ...DEFAULT_RENTED_GPU_SETTINGS, raceMachines: 1 } });
		await t.machines.start();
		expect(t.gpu.launches).toHaveLength(1);
		t.advance(61_000);
		await t.machines.tick();
		expect(t.gpu.launches).toHaveLength(1);
	});

	it('picks up where it was after the object wakes again', async () => {
		const t = setup();
		await t.machines.start();
		const again = new RoomMachines(t.options);
		expect(await again.machineForToken('hash-3')).toBe('i3');
		expect((await again.status()).phase).toBe('starting');
	});

	it('drops a machine whose start-up checks failed and rents the next offer', async () => {
		const t = setup();
		await t.machines.start();
		t.workers.connected.add('i1');
		t.workers.ready.set('i1', 'failed');
		await t.machines.tick();
		expect(t.gpu.stopped).toEqual(['i1']);
		expect(t.gpu.launches).toHaveLength(4);
		expect(t.history().hosts['h1']).toBeDefined();
	});

	it('takes the start script reports and drops a machine whose hello shows the wrong GPU', async () => {
		const t = setup();
		await t.machines.start();
		expect(await t.machines.report('nope', 'step tools')).toBe(false);
		expect(await t.machines.report('hash-1', 'step dance')).toBe(false);
		expect(await t.machines.report('hash-1', 'hello\nNVIDIA GeForce RTX 3060, 12288, 1, 0')).toBe(true);
		expect(await t.machines.report('hash-1', 'step bundle 44 88')).toBe(true);
		expect(await t.machines.report('hash-2', 'hello\nNVIDIA GeForce RTX 4090, 24564, 1, 0')).toBe(true);
		await t.machines.tick();
		expect(t.gpu.stopped).toEqual(['i2']);
		expect(t.gpu.launches).toHaveLength(4);
		expect(t.history().hosts['h2']).toBeDefined();
		const stored = t.storage.data.get('machines') as { candidates: { id: string; hello?: unknown; step?: unknown }[] };
		expect(stored.candidates.find((c) => c.id === 'i1')).toMatchObject({ hello: { gpu: 'NVIDIA GeForce RTX 3060', freeGb: 12 - 1 / 1024 }, step: { name: 'bundle', bytes: 44, total: 88 } });
	});

	it('tells the host how the start goes: machines, steps, cost and a console', async () => {
		const t = setup();
		await t.machines.start();
		await t.machines.report('hash-1', 'hello\nNVIDIA GeForce RTX 3060, 12288, 1, 0');
		await t.machines.report('hash-1', 'step bundle 10 100');
		await t.machines.report('hash-1', 'step bundle 20 100');
		await t.machines.report('hash-1', 'step bundle 60 100');
		await t.machines.report('hash-2', 'hello\nNVIDIA GeForce RTX 4090, 24564, 1, 0');
		t.advance(30_000);
		await t.machines.tick();
		const rental = (await t.machines.status()).rental!;
		expect(rental.machines.map((m) => [m.id, m.stage, m.percent])).toEqual([
			['i1', 'bundle', 60],
			['i3', 'machine', undefined],
			['i4', 'machine', undefined]
		]);
		expect(rental.cost).toBeGreaterThan(0);
		expect(rental.events.map((e) => e.code)).toEqual(['search', 'found', 'rented', 'rented', 'rented', 'hello', 'step', 'step', 'hello', 'dropped', 'rented']);
		expect(rental.events.find((e) => e.code === 'dropped')).toMatchObject({ machine: 'i2', why: 'wrong-gpu' });
		// 10% and 20% are one line; 60% passes a quarter mark.
		expect(rental.events.filter((e) => e.code === 'step').map((e) => (e as { percent?: number }).percent)).toEqual([10, 60]);
	});

	it('lets the host replace one starting machine: it goes, its host is skipped, the next offer is rented', async () => {
		const t = setup();
		await t.machines.start();
		expect(await t.machines.role('i2')).toBe('starting');
		expect(await t.machines.letGo('i2')).toBe('starting');
		expect(t.gpu.stopped).toEqual(['i2']);
		expect(t.gpu.launches).toHaveLength(4);
		expect(t.history().hosts['h2']).toBeDefined();
		const rental = (await t.machines.status()).rental!;
		expect(rental.machines.map((m) => m.id)).toEqual(['i1', 'i3', 'i4']);
		expect(rental.events.find((e) => e.code === 'dropped')).toMatchObject({ machine: 'i2', why: 'host' });
		expect(await t.machines.letGo('i2')).toBeNull();
	});

	it('fails the start when the host replaces the last machine and no offer is left', async () => {
		const t = setup({ settings: { ...DEFAULT_RENTED_GPU_SETTINGS, raceMachines: 1 } });
		t.gpu.provider.create = () => ({ ...fakeProvider().provider.create('k'), offers: async () => [offer('1')] });
		await t.machines.start();
		await t.machines.letGo('i1');
		expect((await t.machines.status()).phase).toBe('failed');
	});

	it('lets the host replace the machine at work with a fresh start', async () => {
		const t = setup();
		await t.machines.start();
		t.workers.connected.add('i1');
		t.workers.ready.set('i1', 'ready');
		await t.machines.tick();
		expect(await t.machines.role('i1')).toBe('working');
		expect(await t.machines.letGo('i1')).toBe('working');
		const status = await t.machines.status();
		expect(t.gpu.stopped).toContain('i1');
		expect(t.history().hosts['h1']).toBeDefined();
		expect(status.phase).toBe('starting');
		expect(status.rental!.machines.map((m) => m.id)).not.toContain('i1');
	});

	it("gives each machine's speeds, cores and memory from its listing", async () => {
		const t = setup();
		t.gpu.provider.create = () => ({ ...fakeProvider().provider.create('k'), offers: async () => [{ ...offer('1'), downMbps: 869.4, upMbps: 412.2, cpuCores: 12, ramGb: 64.2 }] });
		await t.machines.start();
		const status = await t.machines.status();
		const hardware = { downMbps: 869, upMbps: 412, cores: 12, ramGb: 64 };
		expect(status.rental!.machines[0]).toMatchObject({ id: 'i1', hardware });
		expect(status.machine).toMatchObject({ id: 'i1', hardware });
		expect(status.rental!.events.find((e) => e.code === 'rented')).toMatchObject({ hardware });
	});

	it("logs each machine's hardware: the listing's at rent, its own at hello", async () => {
		const t = setup();
		t.gpu.provider.create = () => ({ ...fakeProvider().provider.create('k'), offers: async () => [{ ...offer('1'), specs: { cpu_name: 'AMD EPYC 9755', cpu_ram: 110647 } }] });
		await t.machines.start();
		await t.machines.report('hash-1', 'hello\nNVIDIA GeForce RTX 3060, 12288, 1, 0\nsys cpu AMD EPYC 9755\nsys ram 115975304');
		const events = (await t.machines.status()).rental!.events;
		expect(events.find((e) => e.code === 'rented')).toMatchObject({ specs: { cpu_name: 'AMD EPYC 9755', cpu_ram: 110647 } });
		expect(events.find((e) => e.code === 'hello')).toMatchObject({
			gpus: [{ name: 'NVIDIA GeForce RTX 3060', totalGb: 12 }],
			system: { cpu: 'AMD EPYC 9755', ramGb: 110.6 }
		});
	});

	it('archives older console lines and exports every one, oldest first', async () => {
		const t = setup();
		await t.machines.start();
		t.workers.connected.add('i1');
		t.workers.ready.set('i1', 'ready');
		await t.machines.tick();
		for (let i = 0; i < 2100; i++) await t.machines.activity({ code: 'song', title: `Song ${i}`, step: 'separating' });
		const all = await t.machines.consoleLog();
		const songs = all.filter((e) => e.code === 'song');
		// Every line of the room, none dropped.
		expect(songs.map((e) => (e as { title: string }).title)).toEqual(Array.from({ length: 2100 }, (_, i) => `Song ${i}`));
		expect(all[0]).toMatchObject({ code: 'search' });
		// The screen gets the latest lines only, and each archive page is its own value.
		expect((await t.machines.status()).rental!.events.length).toBeLessThanOrEqual(200);
		expect([...t.storage.data.keys()].filter((key) => key.startsWith('machines-log-')).length).toBeGreaterThan(8);
		// After the object wakes again, the export reads the pages back.
		const again = new RoomMachines(t.options);
		expect(await again.consoleLog()).toEqual(all);
	});

	it('keeps the console going while the machine works, up to its stop', async () => {
		const t = setup();
		await t.machines.start();
		t.workers.connected.add('i1');
		t.workers.ready.set('i1', 'ready');
		await t.machines.tick();
		await t.machines.activity({ code: 'song', title: 'Dreams', step: 'separating' });
		await t.machines.activity({ code: 'swap', why: 'stalled' });
		t.advance(60_000);
		await t.machines.stop('host');
		const events = (await t.machines.status()).rental!.events;
		expect(events.slice(-3)).toMatchObject([
			{ code: 'song', title: 'Dreams', step: 'separating', machine: 'i1', gpu: 'RTX 3060' },
			{ code: 'swap', why: 'stalled', machine: 'i1' },
			{ code: 'stopped', reason: 'host', machine: 'i1' }
		]);
		expect((events.at(-1) as { cost: number }).cost).toBeGreaterThan(0);
	});

	it('drops a machine that has not said hello in time, and keeps one that has', async () => {
		const t = setup();
		await t.machines.start();
		await t.machines.report('hash-1', 'hello\nNVIDIA GeForce RTX 3060, 12288, 1, 0');
		t.advance(60_000);
		await t.machines.tick();
		expect(t.gpu.stopped).toEqual([]);
		t.advance(WORKER_PROFILE.machine.helloSeconds * 1000 - 60_000 + 1_000);
		await t.machines.tick();
		expect(t.gpu.stopped.sort()).toEqual(['i2', 'i3']);
		// The fourth machine joins at 60 s and two more replace the silent ones.
		expect(t.gpu.launches.length).toBeGreaterThanOrEqual(5);
	});

	it('rents nothing without a key, and says why', async () => {
		const t = setup({ key: null });
		expect(await t.machines.worker()).toEqual({ place: 'none', why: 'no-key' });
		expect(t.gpu.launches).toHaveLength(0);
		expect((await t.machines.status()).problem?.code).toBe('no-key');
	});

	it('stops an idle machine at the host limit, and everything when the night ends', async () => {
		const t = setup();
		await t.machines.start();
		expect(await t.machines.starting()).toBe(true);
		t.workers.connected.add('i1');
		t.workers.ready.set('i1', 'ready');
		await t.machines.tick();
		expect(await t.machines.active()).toBe(true);
		// Ready: no longer racing, so the room goes back to its slower wake.
		expect(await t.machines.starting()).toBe(false);
		t.advance(t.hostGpu.settings.idleMinutes * 60_000 + 1);
		await t.machines.tick();
		expect((await t.machines.status()).lastStop?.reason).toBe('idle');
		expect(await t.machines.active()).toBe(false);
		expect(t.gpu.machines.size).toBe(0);

		await t.machines.start();
		await t.machines.stop('closing');
		expect(t.gpu.machines.size).toBe(0);
		expect((await t.machines.status()).spentTonight).toBeGreaterThan(0);
	});

	it('starts no machine for waiting songs after the host stops it, until a new song or Start', async () => {
		const t = setup();
		await t.machines.start();
		t.workers.connected.add('i1');
		t.workers.ready.set('i1', 'ready');
		await t.machines.tick();
		await t.machines.stop('host');
		const launched = t.gpu.launches.length;
		// Song prep asks again for the songs still waiting: no machine is rented for them.
		expect(await t.machines.worker()).toEqual({ place: 'none', why: 'held' });
		expect(t.gpu.launches).toHaveLength(launched);
		// The next song lets a machine start again.
		await t.machines.release();
		const route = t.machines.worker();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(t.gpu.launches.length).toBeGreaterThan(launched);
		await t.machines.stop('closing');
		await route;
		// The hour limit holds the same way; the host's Start lets it go.
		await t.machines.stop('max-hours');
		expect(await t.machines.worker()).toEqual({ place: 'none', why: 'held' });
		await t.machines.startNow();
		expect((await t.machines.status()).phase).toBe('starting');
	});

	it('deletes machines with the room label it lost track of', async () => {
		const t = setup();
		t.gpu.machines.set('stray', { id: 'stray', label: 'songbird-0123456789ab-ABCDEF', state: 'running' });
		t.gpu.machines.set('other', { id: 'other', label: 'songbird-0123456789ab-ZZZZZZ', state: 'running' });
		expect(await t.machines.cleanUp()).toBe(1);
		expect([...t.gpu.machines.keys()]).toEqual(['other']);
	});

	it('tries a failed delete again on later alarms until the machine is gone', async () => {
		const t = setup();
		const rental = t.gpu.provider.create('good-key');
		const realStop = rental.stop;
		let down = true;
		rental.stop = async (id) => {
			if (down) throw new Error('Vast.ai did not answer');
			return realStop(id);
		};
		await t.machines.start();
		t.workers.connected.add('i2');
		t.workers.ready.set('i2', 'ready');
		await t.machines.tick();
		// The two that lost the race could not be deleted: the room still knows them.
		expect((await t.machines.status()).phase).toBe('ready');
		expect([...t.gpu.machines.keys()].sort()).toEqual(['i1', 'i2', 'i3']);
		await t.machines.tick();
		expect([...t.gpu.machines.keys()].sort()).toEqual(['i1', 'i2', 'i3']);
		down = false;
		await t.machines.tick();
		expect([...t.gpu.machines.keys()]).toEqual(['i2']);
		expect(t.gpu.stopped.sort()).toEqual(['i1', 'i3']);
	});

	it('keeps its alarm coming while a stopped machine is still to delete, and forgets one that is gone', async () => {
		const t = setup();
		const rental = t.gpu.provider.create('good-key');
		rental.stop = async () => {
			throw new Error('Vast.ai did not answer');
		};
		await t.machines.start();
		t.workers.connected.add('i1');
		t.workers.ready.set('i1', 'ready');
		await t.machines.tick();
		await t.machines.stop('host');
		expect((await t.machines.status()).phase).toBe('none');
		expect(await t.machines.active()).toBe(true);
		// The provider says they are gone (the delete worked though its answer was lost).
		t.gpu.machines.clear();
		await t.machines.tick();
		expect(await t.machines.active()).toBe(false);
	});

	it('stops trying once the machine has ended itself by its own idle timer', async () => {
		const t = setup();
		const rental = t.gpu.provider.create('good-key');
		rental.stop = async () => {
			throw new Error('Vast.ai did not answer');
		};
		rental.status = async () => {
			throw new Error('Vast.ai did not answer');
		};
		await t.machines.start();
		t.workers.connected.add('i1');
		t.workers.ready.set('i1', 'ready');
		await t.machines.tick();
		await t.machines.stop('host');
		await t.machines.tick();
		expect(await t.machines.active()).toBe(true);
		t.advance((DEFAULT_RENTED_GPU_SETTINGS.idleMinutes * 60 + 601) * 1000);
		await t.machines.tick();
		expect(await t.machines.active()).toBe(false);
	});
});
