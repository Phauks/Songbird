/**
 * The rented GPU without renting anything: the Vast.ai adapter against a stand-in for its API,
 * and the manager's failsafes with a stand-in provider and clock. Run with `bun test box`.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { GpuAccount, GpuOffer, GpuOfferFilter, GpuRental, RentedMachine, WorkerLaunch } from '../src/lib/core/ports.ts';
import { DEFAULT_RENTED_GPU_SETTINGS, machineLabel } from '../src/lib/core/prep/rented-gpu.ts';
import { WORKER_PROFILE } from '../src/lib/core/prep/worker-profile.ts';

/** The profile with a two-machine race and a 3-minute start deadline, whatever the file says. */
const profile = { ...WORKER_PROFILE, machine: { ...WORKER_PROFILE.machine, race: 2, startDeadlineSeconds: 180 } };
import type { GpuProvider } from './gpu-providers.ts';
import { RentedGpu } from './rented-gpu.ts';
import { MemorySecrets } from './secrets.ts';
import { rentRequest, rightsAllowDelete, startScript, VastRental, vastMachine, vastOffer } from './vast.ts';

const launch: WorkerLaunch = {
	label: 'songbird-abc123abc123',
	image: 'vastai/base-image:cuda-12.8.1-auto',
	bundle: { url: 'https://github.com/Phauks/Songbird/releases/download/v0.2.0/songbird-worker-linux-x64.tgz', sha256: 'a'.repeat(64) },
	diskGb: 20,
	port: 8443,
	workerArgs: ['--port', '8443', '--max-seconds', '14700', '--idle-seconds', '1500'],
	link: { ca: 'CA\nPEM', cert: 'CERT\nPEM', key: "KEY'PEM" },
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
			cpu_cores_effective: 6
		});
		expect(offer).toMatchObject({ id: '60561110', gpu: 'RTX 3060', gpuRamGb: 12, dollarsPerHour: 0.0533, cuda: 12.4, place: 'Quebec, CA', cpuCores: 6 });
		expect(vastOffer({ gpu_name: 'no id' })).toBeNull();
	});

	test('finds the worker address from the public IP and the mapped port', () => {
		const running = vastMachine(
			{ actual_status: 'running', public_ipaddr: '65.130.162.74 ', ports: { '8443/tcp': [{ HostIp: '0.0.0.0', HostPort: '33526' }] }, label: 'songbird-x' },
			'7'
		);
		expect(running).toMatchObject({ id: '7', state: 'running', address: '65.130.162.74:33526', label: 'songbird-x' });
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
		expect(script).toContain(`get '${launch.bundle.url}' $D/bundle.tgz`);
		expect(script).toContain('-r $((i*p))-$((i*p+p-1))');
		expect(script).toContain(`'${'a'.repeat(64)}  /tmp/songbird/bundle.tgz' | sha256sum -c -`);
		expect(script).toContain('/opt/songbird/songbird-processor install --models-dir $D/models');
		expect(script).toContain('/opt/songbird/songbird-processor gpu-worker');
		expect(script).toContain("'--max-seconds' '14700'");
		// Vast.ai cuts onstart at 4048 characters.
		expect(script.length).toBeLessThan(4048);
	});

	test('a machine of a room in the browser says hello and reports its steps to the room', () => {
		const script = startScript({ ...launch, link: { roomUrl: 'wss://relay.test/_relay/machine/ABCDEF', token: 't' } });
		const lines = script.split('\n');
		// Hello comes before the download, with what nvidia-smi sees.
		const hello = lines.findIndex((line) => line.startsWith('say "hello'));
		expect(hello).toBeGreaterThan(0);
		expect(lines.findIndex((line) => line.includes('get \''))).toBeGreaterThan(hello);
		expect(script).toContain('nvidia-smi --query-gpu=name,memory.total,memory.used,utilization.gpu --format=csv,noheader,nounits');
		expect(script).toContain('sed \'s#^ws#http#\'');
		for (const step of ['bundle', 'tools', 'models', 'worker']) expect(script).toContain(`say "step ${step}`);
		expect(script.length).toBeLessThan(4048);
		// A machine linked by keys has no room to report to.
		expect(startScript(launch)).toContain('say() { :; }');
	});

	test('the keys reach the machine as Base64 environment values, with the worker port open', () => {
		const body = rentRequest(launch);
		const env = body.env as Record<string, string>;
		expect(env['-p 8443:8443']).toBe('1');
		expect(Buffer.from(env.SB_KEY, 'base64').toString()).toBe("KEY'PEM");
		expect(body).toMatchObject({ image: launch.image, label: launch.label, disk: 20, runtype: 'ssh_proxy' });
		expect(JSON.stringify(body)).not.toContain('KEY\'PEM');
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

/** A provider that rents pretend machines and records what happened to them. */
class FakeRental implements GpuRental {
	readonly id = 'fake';
	readonly name = 'Fake';
	machines = new Map<string, RentedMachine>();
	stopped: string[] = [];
	launches: WorkerLaunch[] = [];
	next = 1;
	/** What `account` answers: null refuses the key, an Error means the provider is unreachable. */
	who: GpuAccount | null | Error = { email: 'host@example.com', balance: 5, canDeleteKey: true };
	keysDeleted = 0;
	async account(): Promise<GpuAccount | null> {
		if (this.who instanceof Error) throw this.who;
		return this.who;
	}
	async deleteKey() {
		this.keysDeleted++;
	}
	/** Offers for rent; one by default, so a single machine is rented. */
	offerIds = ['o1'];
	/** How each offer's machine behaves: running at once unless said otherwise. */
	behaviour = new Map<string, RentedMachine['state']>();
	rentedOffers: string[] = [];
	async offers(): Promise<GpuOffer[]> {
		return this.offerIds.map((id, i) => ({
			id,
			gpu: 'RTX 3060',
			gpuRamGb: 12,
			dollarsPerHour: 0.06 + i / 1000,
			storageDollarsPerGbMonth: 0.2,
			downloadDollarsPerGb: 0.01,
			uploadDollarsPerGb: 0.01,
			reliability: 0.99,
			downMbps: 900,
			upMbps: 900,
			cuda: 13,
			place: 'Here',
			machineId: `m-${id}`,
			hostId: `h-${id}`
		}));
	}
	async start(offer: GpuOffer, launch: WorkerLaunch): Promise<RentedMachine> {
		this.launches.push(launch);
		this.rentedOffers.push(offer.id);
		const state = this.behaviour.get(offer.id) ?? 'running';
		const machine: RentedMachine = { id: String(this.next++), label: launch.label, state, address: state === 'running' ? '127.0.0.1:1' : undefined };
		this.machines.set(machine.id, machine);
		return { ...machine, state: 'starting' };
	}
	async status(id: string) {
		return this.machines.get(id) ?? { id, label: '', state: 'stopped' as const };
	}
	async stop(id: string) {
		this.stopped.push(id);
		this.machines.delete(id);
	}
	async list(prefix: string) {
		return [...this.machines.values()].filter((m) => m.label.startsWith(prefix));
	}
}

describe('rented GPU manager', () => {
	const dirs: string[] = [];
	afterEach(() => {
		for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	});

	const bundle = { url: 'https://example.test/songbird-worker-linux-x64.tgz', sha256: 'b'.repeat(64) };

	async function setup(key: string | null = 'k') {
		const dir = mkdtempSync(join(tmpdir(), 'songbird-gpu-'));
		dirs.push(dir);
		const rental = new FakeRental();
		const provider: GpuProvider = { id: 'fake', name: 'Fake', keyPage: '', create: () => rental };
		const secrets = new MemorySecrets();
		if (key) await secrets.set('fake-api-key', key);
		let now = 1_000_000;
		const ran: string[][] = [];
		/** What each health check answers, in turn; then plain ready. */
		const healths: unknown[] = [];
		const gpu = new RentedGpu({
			dataDir: dir,
			providers: [provider],
			secrets,
			waitStepMs: 1,
			profile,
			resolveBundle: async () => {
				if (!bundle.sha256) throw new Error('No worker bundle');
				return { ...bundle };
			},
			now: () => now,
			makeKeys: async () => {
				ran.push(['keys']);
				return { ca: 'CA', serverCert: 'CERT', serverKey: 'KEY', clientCert: 'CC', clientKey: 'CK' };
			},
			connect: (link) =>
				({
					health: async () => {
						ran.push(['health', link.address]);
						return healths.shift() ?? { ok: true, ready: 'ready' };
					},
					link
				}) as never
		});
		await gpu.update({ provider: 'fake' });
		return { gpu, rental, dir, ran, healths, advance: (ms: number) => (now += ms), secrets };
	}

	test('rents a machine for the first song and sends songs to it once it answers', async () => {
		const { gpu, rental, ran } = await setup();
		const route = await gpu.worker();
		expect(route).toMatchObject({ place: 'rented', machine: '1' });
		expect((route as { client: { link: { address: string; clientCert: string } } }).client.link).toMatchObject({ address: '127.0.0.1:1', clientCert: 'CC' });
		expect(rental.launches).toHaveLength(1);
		const launch = rental.launches[0];
		expect(launch.label.startsWith('songbird-')).toBe(true);
		expect(launch.image).toBe(WORKER_PROFILE.image.rent);
		expect(launch.bundle).toEqual(bundle);
		expect(launch.workerArgs).toContain('--backend');
		expect(launch.link).toEqual({ ca: 'CA', cert: 'CERT', key: 'KEY' });
		expect(ran).toEqual([['keys'], ['health', '127.0.0.1:1']]);
		expect(gpu.status().phase).toBe('ready');
	});

	test('races two machines and keeps the first whose worker answers', async () => {
		const { gpu, rental } = await setup();
		rental.offerIds = ['o1', 'o2', 'o3'];
		rental.behaviour.set('o1', 'starting');
		expect(await gpu.worker()).toMatchObject({ place: 'rented', machine: '2' });
		expect(rental.rentedOffers).toEqual(['o1', 'o2']);
		expect(rental.stopped).toEqual(['1']);
		expect(gpu.status().phase).toBe('ready');
	});

	test('keeps the first machine whose start-up checks pass, and skips a failed host from then on', async () => {
		const { gpu, rental, healths, dir } = await setup();
		rental.offerIds = ['o1', 'o2', 'o3'];
		healths.push({ ok: true, ready: 'failed', checks: { youtube: 'failed: Sign in to confirm you are not a bot', engine: 'ok' } });
		expect(await gpu.worker()).toMatchObject({ place: 'rented' });
		expect(rental.rentedOffers).toEqual(['o1', 'o2']);
		expect(rental.stopped).toEqual(['1']);
		const { readFileSync } = await import('node:fs');
		const history = JSON.parse(readFileSync(join(dir, 'gpu-history.json'), 'utf8'));
		expect(history.hosts['h-o1'].why).toContain('youtube failed');
		expect(Object.keys(history.machines)).toEqual(['m-o2']);
		// The refused host is no longer offered.
		expect((await gpu.preview()).map((o) => o.id)).toEqual(['o2', 'o3']);
	});

	test('waits on a worker still running its checks', async () => {
		const { gpu, rental, healths } = await setup();
		healths.push({ ok: true, ready: 'pending' });
		await gpu.start();
		await gpu.tick();
		expect(gpu.status().phase).toBe('starting');
		await gpu.tick();
		expect(gpu.status().phase).toBe('ready');
		expect(rental.stopped).toEqual([]);
	});

	test('rents one more machine when none is ready by the extra time', async () => {
		const { gpu, rental, advance } = await setup();
		rental.offerIds = ['o1', 'o2', 'o3'];
		rental.behaviour.set('o1', 'starting');
		rental.behaviour.set('o2', 'starting');
		rental.behaviour.set('o3', 'starting');
		await gpu.start();
		expect(rental.rentedOffers).toEqual(['o1', 'o2']);
		advance(profile.machine.raceExtraAfterSeconds * 1000);
		await gpu.tick();
		expect(rental.rentedOffers).toEqual(['o1', 'o2', 'o3']);
	});

	test('replaces a machine that fails to start with the next offer', async () => {
		const { gpu, rental } = await setup();
		rental.offerIds = ['o1', 'o2', 'o3'];
		rental.behaviour.set('o1', 'starting');
		rental.behaviour.set('o2', 'failed');
		expect(await gpu.worker()).toMatchObject({ place: 'rented' });
		expect(rental.rentedOffers).toEqual(['o1', 'o2', 'o3']);
		expect(rental.stopped).toEqual(['2', '1']);
	});

	test('deletes machines not ready by the start deadline, and says so when no offer is left', async () => {
		const { gpu, rental, advance } = await setup();
		rental.offerIds = ['o1', 'o2'];
		rental.behaviour.set('o1', 'starting');
		rental.behaviour.set('o2', 'starting');
		await gpu.start();
		await gpu.tick();
		expect(rental.stopped).toEqual([]);
		expect(gpu.status().phase).toBe('starting');
		advance(180_000);
		await gpu.tick();
		expect(rental.stopped).toEqual(['1', '2']);
		expect(gpu.status().phase).toBe('failed');
		expect(gpu.status().problem?.code).toBe('start-failed');
	});

	test('stopping while machines race deletes them all', async () => {
		const { gpu, rental } = await setup();
		rental.offerIds = ['o1', 'o2'];
		rental.behaviour.set('o1', 'starting');
		rental.behaviour.set('o2', 'starting');
		await gpu.start();
		await gpu.stop('host');
		expect(rental.stopped).toEqual(['1', '2']);
		expect(gpu.status().machine).toBeUndefined();
	});

	test('rents nothing when the worker bundle cannot be found, and says so', async () => {
		const { gpu, rental } = await setup();
		const was = bundle.sha256;
		bundle.sha256 = '';
		try {
			await gpu.start();
		} finally {
			bundle.sha256 = was;
		}
		expect(rental.launches).toHaveLength(0);
		expect(gpu.status()).toMatchObject({ phase: 'failed', problem: { code: 'no-worker' } });
	});

	test('without a key, no song is prepared and the screen says why', async () => {
		const { gpu, rental } = await setup(null);
		expect(await gpu.worker()).toEqual({ place: 'none', why: 'no-key' });
		expect(rental.launches).toHaveLength(0);
		expect(gpu.status().keySaved).toBe(false);
	});

	test('stops an idle machine, one past its hours, and one over the night budget', async () => {
		const { gpu, rental, advance } = await setup();
		await gpu.worker();
		advance(DEFAULT_RENTED_GPU_SETTINGS.idleMinutes * 60_000);
		await gpu.tick();
		expect(rental.stopped).toEqual(['1']);
		expect(gpu.status().lastStop?.reason).toBe('idle');

		await gpu.worker();
		gpu.busy(true);
		advance(DEFAULT_RENTED_GPU_SETTINGS.maxHours * 3_600_000);
		await gpu.tick();
		expect(gpu.status().lastStop?.reason).toBe('max-hours');

		// Tonight's two machines cost about $0.28 so far; a lower budget stops the next one at once.
		await gpu.update({ nightBudget: 0.3 });
		await gpu.worker();
		gpu.busy(true);
		advance(30 * 60_000);
		await gpu.tick();
		expect(gpu.status().lastStop?.reason).toBe('budget');
		expect(rental.stopped).toEqual(['1', '2', '3']);
		// Over budget, no new machine is rented.
		expect(await gpu.worker()).toEqual({ place: 'none', why: 'budget' });
		expect(rental.launches).toHaveLength(3);
		expect(gpu.status().problem?.code).toBe('budget');
	});

	test('a swap deletes the machine, skips its host, and rents a fresh one at once', async () => {
		const { gpu, rental, dir } = await setup();
		rental.offerIds = ['o1', 'o2', 'o3'];
		const first = await gpu.worker();
		expect(first).toMatchObject({ machine: '1' });
		await gpu.replace('1', 'stopped answering');
		expect(rental.stopped).toEqual(['2', '1']);
		expect(gpu.status().problem?.code).toBe('unreachable');
		const { readFileSync } = await import('node:fs');
		expect(JSON.parse(readFileSync(join(dir, 'gpu-history.json'), 'utf8')).hosts['h-o1'].why).toBe('stopped answering');
		// The next song gets a new machine, not the skipped host.
		expect(await gpu.worker()).toMatchObject({ place: 'rented', machine: '3' });
		expect(rental.rentedOffers).toEqual(['o1', 'o2', 'o2', 'o3']);
		expect(rental.stopped).toEqual(['2', '1', '4']);
		// Asking to replace a machine that is already gone does nothing.
		await gpu.replace('1', 'again');
		expect(rental.stopped).toEqual(['2', '1', '4']);
	});

	test('stopping it, closing Songbird, and machines left from before are all stopped', async () => {
		const { gpu, rental } = await setup();
		await gpu.worker();
		await gpu.stop('host');
		expect(rental.stopped).toEqual(['1']);

		await gpu.worker();
		await gpu.close();
		expect(rental.stopped).toEqual(['1', '2']);

		// A machine of this install that a crash left behind, and one that is someone else's.
		const label = rental.launches[0].label;
		rental.machines.set('9', { id: '9', label, state: 'running' });
		rental.machines.set('10', { id: '10', label: machineLabel('ffffffffffff'), state: 'running' });
		expect(await gpu.cleanUpLeftovers()).toBe(1);
		expect(rental.stopped).toEqual(['1', '2', '9']);
		expect(rental.machines.has('10')).toBe(true);
	});

	test('signs in only with a key the provider takes, and shows whose account it is', async () => {
		const { gpu, rental, secrets } = await setup(null);
		expect(gpu.status().keySaved).toBe(false);
		expect(await gpu.signIn('x')).toBe('format');
		rental.who = null;
		expect(await gpu.signIn('refused-key-123')).toBe('refused');
		rental.who = new Error('offline');
		expect(await gpu.signIn('good-key-123')).toBe('unreachable');
		expect(await secrets.get('fake-api-key')).toBeNull();
		rental.who = { email: 'host@example.com', balance: 5, canDeleteKey: true };
		expect(await gpu.signIn(' good-key-123 ')).toBe('ok');
		expect(await secrets.get('fake-api-key')).toBe('good-key-123');
		expect(gpu.status()).toMatchObject({ keySaved: true, account: { email: 'host@example.com', balance: 5, canDeleteKey: true } });
	});

	test('signing out stops the machine, can delete the key at the provider, and forgets it here', async () => {
		const { gpu, rental, secrets } = await setup();
		await gpu.worker();
		expect(await gpu.signOut(true)).toEqual({ deleted: true });
		expect(rental.stopped).toEqual(['1']);
		expect(rental.keysDeleted).toBe(1);
		expect(gpu.status()).toMatchObject({ keySaved: false, lastStop: { reason: 'signed-out' } });
		expect(gpu.status().account).toBeUndefined();
		expect(await secrets.get('fake-api-key')).toBeNull();
		// Without asking, the key is only forgotten here.
		await gpu.signIn('another-key-1');
		expect(await gpu.signOut(false)).toEqual({ deleted: false });
		expect(rental.keysDeleted).toBe(1);
	});

	test('a key the provider stops taking rents nothing and says so', async () => {
		const { gpu, rental, advance } = await setup();
		await gpu.checkAccount();
		rental.who = null;
		advance(11 * 60_000);
		await gpu.tick();
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(gpu.status().problem?.code).toBe('key-refused');
		expect(await gpu.worker()).toMatchObject({ place: 'none' });
		expect(rental.launches).toHaveLength(0);
		expect(gpu.status().problem?.code).toBe('key-refused');
	});

	test('never sends the key back, and keeps settings and spending across a restart', async () => {
		const { gpu, dir } = await setup();
		await gpu.worker();
		gpu.songDone(240);
		expect(JSON.stringify(gpu.status())).not.toContain('"k"');
		const again = new RentedGpu({ dataDir: dir, providers: [], secrets: new MemorySecrets() });
		expect(again.settings).toMatchObject({ provider: 'fake' });
		expect(again.status().spentTonight).toBeGreaterThan(0);
	});
});
