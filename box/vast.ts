/**
 * Vast.ai, behind the `GpuRental` port (src/lib/core/ports.ts). This is the only file that knows
 * about Vast.ai; removing it and its line in box/gpu-providers.ts removes the provider
 * (Trevor, 2026-12-04: "design port and seams so it can easily be removed if deemed ineffective").
 *
 * Vast.ai's REST API (https://docs.vast.ai/api-reference, read 2026-12-04):
 *
 * - `POST /api/v0/bundles/` searches offers (`gpu_ram` in MB, `dph_total` in $/hour).
 * - `PUT /api/v0/asks/{offer}/` rents one and answers `new_contract`, the instance id. `env` is a
 *   JSON object; a port is opened with the key `-p 8443:8443` (creating-instances-with-api).
 *   `onstart` runs after Vast's own start-up for the ssh run types, at most 4048 characters.
 * - `GET /api/v0/instances/{id}/` reports `actual_status`, `public_ipaddr` and `ports`, where
 *   `ports["8443/tcp"][0].HostPort` is the public port (as vast-cli reads it). An instance whose
 *   status becomes `exited`, `unknown` or `offline` "will never reach running".
 * - `DELETE /api/v0/instances/{id}/` deletes it for good.
 * - Signing in: Vast.ai has no sign-in for apps, only API keys (api-reference/authentication).
 *   `GET /api/v0/users/current` answers `email`, `balance` and `key_id` for the key that asks
 *   (accounts/show-user; the authentication page calls the balance `credit`, so both are read).
 *   `GET /api/v0/auth/apikeys` lists keys with their `rights`, and
 *   `DELETE /api/v0/auth/apikeys/{id}` deletes one, which needs the `user_write` permission
 *   (accounts/show-api-keys, accounts/delete-api-key, permissions-and-authorization). How a
 *   full-access key's `rights` look is not documented: we take empty rights as full access, and
 *   anything else must name `user_write` (our own reading, untested against the live API).
 *
 * The machine's own failsafe: every instance gets `CONTAINER_API_KEY`, a key that can only start,
 * stop or destroy that one instance, and `CONTAINER_ID` (docs.vast.ai docker-environment). The
 * start script below uses them to delete the machine when the worker ends for any reason, and at
 * a hard time limit whatever the worker is doing, so it ends even if this computer is off.
 *
 * Vast.ai has no spending cap of its own: its prepaid credit is the cap, since instances are
 * stopped when the balance reaches zero (docs.vast.ai billing). docs/rented-gpu.md says so.
 */
import type { GpuAccount, GpuOffer, GpuOfferFilter, GpuRental, RentedMachine, WorkerLaunch } from '../src/lib/core/ports.ts';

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
		private readonly fetcher: Fetch = fetch,
		private readonly base = API
	) {}

	async #call(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
		const response = await this.fetcher(`${this.base}${path}`, {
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
			type: 'ondemand',
			order: [['dph_total', 'asc']],
			limit: 64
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
			const json = await this.#call('GET', `/instances/?${query}`);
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
		const balance = user.balance ?? user.credit;
		return {
			email: typeof user.email === 'string' && user.email ? user.email : undefined,
			balance: typeof balance === 'number' && Number.isFinite(balance) ? balance : undefined,
			canDeleteKey: await this.#canDeleteKey(user.key_id)
		};
	}

	/** Whether this key may delete itself; false whenever that cannot be told. */
	async #canDeleteKey(keyId: unknown): Promise<boolean> {
		if (typeof keyId !== 'number' && typeof keyId !== 'string') return false;
		try {
			const json = await this.#call('GET', '/auth/apikeys');
			const keys = Array.isArray(json.apikeys) ? (json.apikeys as Record<string, unknown>[]) : [];
			const mine = keys.find((key) => String(key.id) === String(keyId));
			return mine ? rightsAllowDelete(mine.rights) : false;
		} catch {
			return false;
		}
	}

	async deleteKey(): Promise<void> {
		const user = await this.#call('GET', '/users/current');
		const keyId = user.key_id;
		if (typeof keyId !== 'number' && typeof keyId !== 'string') throw new Error('Vast.ai did not say which key this is');
		await this.#call('DELETE', `/auth/apikeys/${encodeURIComponent(String(keyId))}`);
	}
}

/** Whether a key's `rights` include deleting keys: empty rights are a full-access key. */
export function rightsAllowDelete(rights: unknown): boolean {
	if (rights === null || rights === undefined || rights === '') return true;
	let value = rights;
	if (typeof rights === 'string') {
		try {
			value = JSON.parse(rights);
		} catch {
			return rights.includes('user_write');
		}
	}
	if (value && typeof value === 'object' && Object.keys(value).length === 0) return true;
	return JSON.stringify(value).includes('"user_write"');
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
		place: typeof o.geolocation === 'string' ? o.geolocation : ''
	};
}

/** One Vast.ai instance as a `RentedMachine`. */
export function vastMachine(o: Record<string, unknown>, id: string, port = 8443): RentedMachine {
	const status = String(o.actual_status ?? '');
	const intended = String(o.intended_status ?? '');
	const ports = (o.ports ?? {}) as Record<string, { HostPort?: string | number }[] | undefined>;
	const hostPort = ports[`${port}/tcp`]?.[0]?.HostPort;
	const ip = typeof o.public_ipaddr === 'string' ? o.public_ipaddr.trim() : '';
	const address = ip && hostPort ? `${ip}:${hostPort}` : undefined;
	let state: RentedMachine['state'] = 'starting';
	if (status === 'running') state = 'running';
	else if (status === 'exited' || status === 'offline' || status === 'unknown') state = 'failed';
	if (intended === 'stopped' || status === 'stopped') state = 'stopped';
	return {
		id,
		label: typeof o.label === 'string' ? o.label : '',
		state,
		address,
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
 * The start script. It fetches the worker, checks its hash, gets the model and runs the worker
 * with the link keys; when the worker ends, for whatever reason, the machine deletes itself. A
 * background timer deletes it at the hard limit whatever happens. The link keys arrive as Base64
 * environment variables, so no line break has to survive the provider's settings.
 */
export function startScript(launch: WorkerLaunch): string {
	const dir = '/tmp/songbird';
	const destroy =
		'curl -fsS -X DELETE -H "Authorization: Bearer $CONTAINER_API_KEY" "https://console.vast.ai/api/v0/instances/$CONTAINER_ID/" -d {}';
	const lines = [
		`D=${dir}; mkdir -p $D`,
		`gone() { ${destroy}; }`,
		`(sleep ${Math.round(launch.hardStopSeconds)}; gone) >/dev/null 2>&1 &`,
		`export SONGBIRD_LINK_CA="$(echo "$SB_CA" | base64 -d)" SONGBIRD_LINK_CERT="$(echo "$SB_CERT" | base64 -d)" SONGBIRD_LINK_KEY="$(echo "$SB_KEY" | base64 -d)"`,
		`export LD_LIBRARY_PATH=/app:\${LD_LIBRARY_PATH:-} SONGBIRD_AUDIOCPP=/app/audiocpp_cli`,
		`curl -fsSL ${quoted(launch.workerUrl)} -o $D/worker && echo ${quoted(`${launch.workerSha256}  ${dir}/worker`)} | sha256sum -c - && chmod +x $D/worker` +
			` && $D/worker install --models-dir $D/models >$D/install.log 2>&1` +
			` && $D/worker gpu-worker ${launch.workerArgs.map(quoted).join(' ')} >$D/worker.log 2>&1`,
		'gone'
	];
	return lines.join('\n');
}

/** The body of Vast.ai's create-instance call. */
export function rentRequest(launch: WorkerLaunch): Record<string, unknown> {
	const b64 = (text: string) => Buffer.from(text).toString('base64');
	return {
		image: launch.image,
		label: launch.label,
		disk: launch.diskGb,
		// The ssh run type replaces the image's entrypoint with Vast.ai's and then runs onstart;
		// no ssh key is needed, as nobody logs in.
		runtype: 'ssh_proxy',
		target_state: 'running',
		cancel_unavail: true,
		env: {
			[`-p ${launch.port}:${launch.port}`]: '1',
			SB_CA: b64(launch.link.ca),
			SB_CERT: b64(launch.link.cert),
			SB_KEY: b64(launch.link.key)
		},
		onstart: startScript(launch)
	};
}
