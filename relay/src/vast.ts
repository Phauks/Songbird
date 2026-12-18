/**
 * Vast.ai, behind the `GpuRental` port (src/lib/core/ports.ts). This is the only file that knows
 * about Vast.ai; removing it and its line in relay/src/gpu-providers.ts removes the provider
 * (Trevor, 2026-12-04: "design port and seams so it can easily be removed if deemed ineffective").
 *
 * Vast.ai's REST API (https://docs.vast.ai/api-reference, read 2026-12-04):
 *
 * - `POST /api/v0/bundles/` searches offers (`gpu_ram` in MB, `dph_total` in $/hour).
 * - `PUT /api/v0/asks/{offer}/` rents one and answers `new_contract`, the instance id. `env` is a
 *   JSON object of environment variables (creating-instances-with-api). `onstart` runs after
 *   Vast's own start-up for the ssh run types, at most 4048 characters.
 * - `GET /api/v0/instances/{id}/` reports `actual_status`. An instance whose status becomes
 *   `exited`, `unknown` or `offline` "will never reach running".
 * - `DELETE /api/v0/instances/{id}/` deletes it for good. Listing instances moved to
 *   `GET /api/v1/instances/` (v0 answered 410 "deprecated" on 2026-12-04), and a deleted instance
 *   answers `{"instances": null}` from the single-instance call.
 * - Signing in: Vast.ai has no sign-in for apps, only API keys (api-reference/authentication).
 *   `GET /api/v0/users/current` answers `email`, `key_id` and the key's `rights` for the key that
 *   asks (accounts/show-user). `DELETE /api/v0/auth/apikeys/{id}` deletes a key, which needs the
 *   `user_write` permission (accounts/delete-api-key, permissions-and-authorization).
 *   Checked against the live API on 2026-12-04 with a full-access key: the prepaid credit people
 *   see is `credit` (`balance` was 0 with $5 of credit), and `rights` is an object like
 *   `{"api": {"user_write": {}, "instance_write": {}, ...}}`. The key list
 *   (`GET /api/v0/auth/apikeys`) carries no rights but does carry key fields, so it is not read.
 *
 * The machine's own failsafe: every instance gets `CONTAINER_API_KEY`, a key that can only start,
 * stop or destroy that one instance, and `CONTAINER_ID` (docs.vast.ai docker-environment). The
 * start script below uses them to delete the machine when the worker ends for any reason, and at
 * a hard time limit whatever the worker is doing, so it ends even if the room cannot reach it.
 *
 * Vast.ai has no spending cap of its own: its prepaid credit is the cap, since instances are
 * stopped when the balance reaches zero (docs.vast.ai billing). docs/rented-gpu.md says so.
 */
import type { GpuAccount, GpuOffer, GpuOfferFilter, GpuRental, RentedMachine, WorkerLaunch } from '../../src/lib/core/ports.ts';
import { WORKER_HOME } from '../../src/lib/core/prep/worker-profile.ts';

const API = 'https://console.vast.ai/api/v0';

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** Vast.ai said no; `status` tells a refused key (401, 403) from other trouble. */
export class VastError extends Error {
	constructor(
		readonly status: number,
		message: string
	) {
		super(message);
	}
}

export class VastRental implements GpuRental {
	readonly id = 'vast';
	readonly name = 'Vast.ai';

	constructor(
		private readonly apiKey: string,
		// A wrapper, not `fetch` itself: called as a method, Workers refuse it ("Illegal invocation",
		// https://developers.cloudflare.com/workers/observability/errors/#illegal-invocation-errors).
		private readonly fetcher: Fetch = (url, init) => fetch(url, init),
		private readonly base = API
	) {}

	/** `version` v1 is for the instance list: v0 answers 410 "deprecated" there (live API, 2026-12-04). */
	async #call(method: string, path: string, body?: unknown, version: 'v0' | 'v1' = 'v0'): Promise<Record<string, unknown>> {
		const base = version === 'v1' ? this.base.replace(/\/v0$/, '/v1') : this.base;
		const response = await this.fetcher(`${base}${path}`, {
			method,
			headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(30_000)
		});
		const text = await response.text();
		let json: Record<string, unknown> = {};
		try {
			json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
		} catch {
			// Not JSON: keep the status line for the message below.
		}
		if (!response.ok || json.success === false) {
			const said = typeof json.msg === 'string' ? json.msg : typeof json.error === 'string' ? json.error : text.slice(0, 200);
			throw new VastError(response.status, `Vast.ai answered ${response.status}: ${said}`);
		}
		return json;
	}

	async offers(filter: GpuOfferFilter): Promise<GpuOffer[]> {
		const json = await this.#call('POST', '/bundles/', {
			verified: { eq: true },
			rentable: { eq: true },
			rented: { eq: false },
			num_gpus: { eq: 1 },
			gpu_ram: { gte: filter.minGpuRamGb * 1024 },
			reliability: { gte: filter.minReliability },
			inet_down: { gte: filter.minMbps },
			inet_up: { gte: filter.minMbps },
			cuda_max_good: { gte: filter.minCuda },
			disk_space: { gte: filter.diskGb },
			direct_port_count: { gte: 1 },
			dph_total: { lte: filter.maxDollarsPerHour },
			...(filter.minCpuCores ? { cpu_cores_effective: { gte: filter.minCpuCores } } : {}),
			// Data into the machine is the offer's inet_down_cost (see vastOffer).
			...(filter.maxDataInDollarsPerGb !== undefined ? { inet_down_cost: { lte: filter.maxDataInDollarsPerGb } } : {}),
			...field('gpu_name', filter.gpus, filter.excludeGpus),
			// Vast.ai's geolocation filter takes a list of country codes (checked live 2026-12-04).
			...field('geolocation', filter.countries, undefined),
			...field('host_id', filter.onlyHosts && vastIds(filter.onlyHosts), filter.avoidHosts && vastIds(filter.avoidHosts)),
			...field('machine_id', filter.onlyMachines && vastIds(filter.onlyMachines), undefined),
			type: 'ondemand',
			order: [['dph_total', 'asc']],
			limit: filter.limit ?? 64
		});
		const offers = Array.isArray(json.offers) ? json.offers : [];
		return offers.map(vastOffer).filter((offer): offer is GpuOffer => offer !== null);
	}

	async start(offer: GpuOffer, launch: WorkerLaunch): Promise<RentedMachine> {
		const json = await this.#call('PUT', `/asks/${encodeURIComponent(offer.id)}/`, rentRequest(launch));
		const id = json.new_contract;
		if (typeof id !== 'number' && typeof id !== 'string') throw new Error('Vast.ai did not say which instance it made');
		return { id: String(id), label: launch.label, state: 'starting', dollarsPerHour: offer.dollarsPerHour, gpu: offer.gpu, place: offer.place };
	}

	async status(machineId: string): Promise<RentedMachine> {
		const json = await this.#call('GET', `/instances/${encodeURIComponent(machineId)}/`);
		// A deleted instance answers {"instances": null} (seen on the live API, 2026-12-04).
		if ('instances' in json && !json.instances) return { id: machineId, label: '', state: 'stopped', message: 'gone' };
		const instance = (json.instances ?? json) as Record<string, unknown>;
		return vastMachine(instance, machineId);
	}

	async stop(machineId: string): Promise<void> {
		await this.#call('DELETE', `/instances/${encodeURIComponent(machineId)}/`, {});
	}

	async list(labelPrefix: string): Promise<RentedMachine[]> {
		const found: RentedMachine[] = [];
		let token: string | undefined;
		// 25 a page; a few pages is far more than one person rents.
		for (let page = 0; page < 8; page++) {
			const query = new URLSearchParams({ limit: '25' });
			if (token) query.set('after_token', token);
			const json = await this.#call('GET', `/instances/?${query}`, undefined, 'v1');
			const rows = Array.isArray(json.instances) ? (json.instances as Record<string, unknown>[]) : [];
			for (const row of rows) {
				if (typeof row.label === 'string' && row.label.startsWith(labelPrefix)) found.push(vastMachine(row, String(row.id)));
			}
			token = typeof json.next_token === 'string' && json.next_token ? json.next_token : undefined;
			if (!token) break;
		}
		return found;
	}

	async account(): Promise<GpuAccount | null> {
		let user: Record<string, unknown>;
		try {
			user = await this.#call('GET', '/users/current');
		} catch (error) {
			if (error instanceof VastError && (error.status === 401 || error.status === 403)) return null;
			throw error;
		}
		// The credit people see on Vast.ai is `credit`; `balance` is what is owed (0 when prepaid).
		const credit = typeof user.credit === 'number' ? user.credit : user.balance;
		const hasKeyId = typeof user.key_id === 'number' || typeof user.key_id === 'string';
		return {
			email: typeof user.email === 'string' && user.email ? user.email : undefined,
			balance: typeof credit === 'number' && Number.isFinite(credit) ? credit : undefined,
			canDeleteKey: hasKeyId && rightsAllowDelete(user.rights)
		};
	}

	async deleteKey(): Promise<void> {
		const user = await this.#call('GET', '/users/current');
		const keyId = user.key_id;
		if (typeof keyId !== 'number' && typeof keyId !== 'string') throw new Error('Vast.ai did not say which key this is');
		await this.#call('DELETE', `/auth/apikeys/${encodeURIComponent(String(keyId))}`);
	}
}

/** Whether a key's `rights` include deleting keys (`user_write`); false when they are not given. */
export function rightsAllowDelete(rights: unknown): boolean {
	if (rights === null || rights === undefined || rights === '') return false;
	let value = rights;
	if (typeof rights === 'string') {
		try {
			value = JSON.parse(rights);
		} catch {
			return rights.includes('user_write');
		}
	}
	return JSON.stringify(value).includes('"user_write"');
}

/** Ids as Vast.ai stores them: numbers when they are numbers. */
function vastIds(ids: readonly string[]): (string | number)[] {
	return ids.map((id) => (/^\d+$/.test(id) ? Number(id) : id));
}

/** One search field with `in` and `notin` lists (operators as vast-cli writes them), or nothing. */
function field(name: string, only: readonly unknown[] | undefined, never: readonly unknown[] | undefined): Record<string, Record<string, unknown>> {
	const ops: Record<string, unknown> = {};
	if (only?.length) ops.in = only;
	if (never?.length) ops.notin = never;
	return Object.keys(ops).length ? { [name]: ops } : {};
}

function num(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0;
}

/** One Vast.ai offer as a `GpuOffer`; null when it lacks an id. */
export function vastOffer(raw: unknown): GpuOffer | null {
	if (!raw || typeof raw !== 'object') return null;
	const o = raw as Record<string, unknown>;
	const id = o.ask_contract_id ?? o.id;
	if (typeof id !== 'number' && typeof id !== 'string') return null;
	return {
		id: String(id),
		gpu: typeof o.gpu_name === 'string' ? o.gpu_name : 'GPU',
		gpuRamGb: num(o.gpu_ram) / 1024,
		// dph_base is the machine alone; storage is added for the disk Songbird asks for.
		dollarsPerHour: num(o.dph_base ?? o.dph_total),
		storageDollarsPerGbMonth: num(o.storage_cost),
		// inet_up is the machine sending, which is our download.
		downloadDollarsPerGb: num(o.inet_up_cost),
		uploadDollarsPerGb: num(o.inet_down_cost),
		reliability: num(o.reliability2 ?? o.reliability),
		downMbps: num(o.inet_down),
		upMbps: num(o.inet_up),
		cuda: num(o.cuda_max_good),
		place: typeof o.geolocation === 'string' ? o.geolocation : '',
		cpuCores: typeof o.cpu_cores_effective === 'number' ? o.cpu_cores_effective : undefined,
		cpuGhz: typeof o.cpu_ghz === 'number' && o.cpu_ghz > 0 ? o.cpu_ghz : undefined,
		// cpu_ram is the offer's own share in MB: the same machine listed at half the GPUs lists half
		// the memory (64225 at gpu_frac 0.5, 32112 at 0.25; live offer search, 2026-12-12).
		ramGb: typeof o.cpu_ram === 'number' && o.cpu_ram > 0 ? Math.round(o.cpu_ram / 100) / 10 : undefined,
		machineId: typeof o.machine_id === 'number' || typeof o.machine_id === 'string' ? String(o.machine_id) : undefined,
		hostId: typeof o.host_id === 'number' || typeof o.host_id === 'string' ? String(o.host_id) : undefined,
		specs: vastSpecs(o)
	};
}

/**
 * The listing's hardware kept for the exported console, as Vast.ai names the fields of an offer
 * (`POST /api/v0/bundles/`, read from a live answer on 2026-12-05): processor, memory (MB), disk
 * (name, MB/s, GB), motherboard and PCIe (generation, GB/s, lanes), GPU (memory MB and GB/s,
 * power W, compute capability, TFLOPS, DLPerf), driver and CUDA, network (Mbps), reliability,
 * verification, ids and prices. The offer's IP address is left out.
 */
export const VAST_SPEC_FIELDS = [
	'gpu_name',
	'num_gpus',
	'gpu_ram',
	'gpu_mem_bw',
	'gpu_max_power',
	'gpu_lanes',
	'gpu_frac',
	'compute_cap',
	'total_flops',
	'dlperf',
	'bw_nvlink',
	'cpu_name',
	'cpu_arch',
	'cpu_cores',
	'cpu_cores_effective',
	'cpu_ghz',
	'cpu_ram',
	'has_avx',
	'mobo_name',
	'pci_gen',
	'pcie_bw',
	'disk_name',
	'disk_bw',
	'disk_space',
	'driver_version',
	'cuda_max_good',
	'os_version',
	'inet_up',
	'inet_down',
	'direct_port_count',
	'static_ip',
	'reliability2',
	'verification',
	'hosting_type',
	'vms_enabled',
	'geolocation',
	'host_id',
	'machine_id',
	'dph_base',
	'dph_total',
	'storage_cost',
	'inet_up_cost',
	'inet_down_cost'
] as const;

function vastSpecs(o: Record<string, unknown>): Record<string, string | number | boolean> {
	const specs: Record<string, string | number | boolean> = {};
	for (const field of VAST_SPEC_FIELDS) {
		const value = o[field];
		if (typeof value === 'number' ? Number.isFinite(value) : typeof value === 'boolean' || (typeof value === 'string' && value))
			specs[field] = typeof value === 'string' ? value.slice(0, 120) : (value as number | boolean);
	}
	return specs;
}

/** One Vast.ai instance as a `RentedMachine`. */
export function vastMachine(o: Record<string, unknown>, id: string): RentedMachine {
	const status = String(o.actual_status ?? '');
	const intended = String(o.intended_status ?? '');
	let state: RentedMachine['state'] = 'starting';
	if (status === 'running') state = 'running';
	else if (status === 'exited' || status === 'offline' || status === 'unknown') state = 'failed';
	if (intended === 'stopped' || status === 'stopped') state = 'stopped';
	return {
		id,
		label: typeof o.label === 'string' ? o.label : '',
		state,
		dollarsPerHour: o.dph_total === undefined ? undefined : num(o.dph_total),
		gpu: typeof o.gpu_name === 'string' ? o.gpu_name : undefined,
		place: typeof o.geolocation === 'string' ? o.geolocation : undefined,
		message: typeof o.status_msg === 'string' && o.status_msg ? o.status_msg : undefined
	};
}

/** Text safe inside single quotes in the start script. */
function quoted(text: string): string {
	return `'${text.replaceAll("'", "'\\''")}'`;
}

/**
 * The start script. It fetches Songbird's programs (the bundle, checked against its SHA-256),
 * yt-dlp and the models, and runs the worker; when the worker ends, for whatever reason, the
 * machine deletes itself. A background timer deletes it at the hard limit whatever happens.
 */
export function startScript(launch: WorkerLaunch): string {
	const dir = '/tmp/songbird';
	const worker = `${WORKER_HOME}/songbird-processor`;
	const destroy =
		'curl -fsS -m 30 -X DELETE -H "Authorization: Bearer $CONTAINER_API_KEY" "https://console.vast.ai/api/v0/instances/$CONTAINER_ID/" -d {}';
	const lines = [
		`D=${dir}; mkdir -p $D ${WORKER_HOME}`,
		// The delete is asked again every 30 s until Vast.ai takes it: one lost request would
		// otherwise leave the machine billed until the room's own retries reach it.
		`gone() { while ! ${destroy}; do sleep 30; done; }`,
		`(sleep ${Math.round(launch.hardStopSeconds)}; gone) >/dev/null 2>&1 &`,
		// GitHub caps each download connection, so the bundle comes in 8 byte ranges at once: 87.5 MB
		// took 46 s instead of 125 s, and 1.0 s instead of 11.2 s (docs/vast-host-study.md). On a
		// flaky line ranges were slower, so any failure or a range past 90 s falls back to one stream.
		// The size comes from a one-byte range (Content-Range), since the release's storage refuses HEAD.
		'get() { n=$(curl -fsSL -r 0-0 -D - -o /dev/null "$1" | tr -d \'\\r\' | awk -F/ \'tolower($0)~/^content-range:/{l=$2} END{print l+0}\'); echo $n > "$2.size"; if [ "$n" -gt 8000000 ]; then p=$(((n+7)/8)); w=; for i in 0 1 2 3 4 5 6 7; do curl -fsSL --max-time 90 -r $((i*p))-$((i*p+p-1)) -o "$2.$i" "$1" & w="$w $!"; done; k=1; for x in $w; do wait $x || k=0; done; if [ $k = 1 ] && cat "$2".0 "$2".1 "$2".2 "$2".3 "$2".4 "$2".5 "$2".6 "$2".7 > "$2"; then rm -f "$2".?; return 0; fi; rm -f "$2".?; fi; curl -fsSL -o "$2" "$1"; }',
		// Reports to the room while starting (src/lib/core/prep/machine-report.ts): hello first, with
		// what nvidia-smi sees, then each step, and the download's bytes every 2 s. A report that
		// fails is let go: the room still has its deadlines. The room's address and token are in
		// SONGBIRD_ROOM_URL and SONGBIRD_ROOM_TOKEN, which the worker reads too.
		'R=$(echo "$SONGBIRD_ROOM_URL" | sed \'s#^ws#http#\'); say() { curl -fsS -m 5 -H "authorization: Bearer $SONGBIRD_ROOM_TOKEN" --data-binary "$1" "$R" >/dev/null 2>&1; true; }',
		// Then the machine as it sees itself (machine-report.ts, MachineSystem): processor, cores,
		// memory in kB, driver, CUDA, free disk in kB, kernel and system.
		'say "hello\n$(nvidia-smi --query-gpu=name,memory.total,memory.used,utilization.gpu --format=csv,noheader,nounits 2>&1 | head -8)' +
			"\nsys cpu $(grep -m1 'model name' /proc/cpuinfo | cut -d: -f2-)\nsys cores $(nproc)\nsys ram $(awk '/MemTotal/{print $2}' /proc/meminfo)" +
			"\nsys driver $(nvidia-smi --query-gpu=driver_version --format=csv,noheader 2>/dev/null | head -1)\nsys cuda $(nvidia-smi 2>/dev/null | grep -o 'CUDA Version: [0-9.]*' | cut -d' ' -f3)" +
			"\nsys disk $(df -Pk /tmp | awk 'NR==2{print $4}')\nsys kernel $(uname -r)\nsys os $(. /etc/os-release 2>/dev/null; echo $PRETTY_NAME)\"",
		// Songbird's programs, checked against the SHA-256 the room read when it rented.
		`say "step bundle"; get ${quoted(launch.bundle.url)} $D/bundle.tgz & g=$!; ` +
			'while kill -0 $g 2>/dev/null; do sleep 2; say "step bundle $(du -cb $D/bundle.tgz* 2>/dev/null | tail -1 | cut -f1) $(cat $D/bundle.tgz.size 2>/dev/null)"; done; ' +
			`wait $g && echo ${quoted(`${launch.bundle.sha256}  ${dir}/bundle.tgz`)} | sha256sum -c - >/dev/null && tar xzf $D/bundle.tgz -C ${WORKER_HOME}` +
			` && say "step tools" && ${worker} tools install --dir ${WORKER_HOME}/tools >$D/tools.log 2>&1` +
			` && say "step models" && ${worker} install --models-dir $D/models${launch.partsModel ? ` --model ${quoted(launch.partsModel)}` : ''} >$D/install.log 2>&1` +
			` && say "step worker" && ${worker} gpu-worker ${launch.workerArgs.map(quoted).join(' ')} >$D/worker.log 2>&1`,
		'gone'
	];
	return lines.join('\n');
}

/** The body of Vast.ai's create-instance call. */
export function rentRequest(launch: WorkerLaunch): Record<string, unknown> {
	const env: Record<string, string> = { SONGBIRD_ROOM_URL: launch.link.roomUrl, SONGBIRD_ROOM_TOKEN: launch.link.token };
	return {
		image: launch.image,
		label: launch.label,
		disk: launch.diskGb,
		// The ssh run type replaces the image's entrypoint with Vast.ai's and then runs onstart;
		// no ssh key is needed, as nobody logs in.
		runtype: 'ssh_proxy',
		target_state: 'running',
		cancel_unavail: true,
		env,
		onstart: startScript(launch)
	};
}
