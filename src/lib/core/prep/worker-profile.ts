/**
 * The rented GPU worker's profile: which image is rented, which bundle of Songbird's programs it
 * fetches, which engine backend, and what a machine must have. It lives in one file,
 * `worker/profile.json`, which CI also reads when it publishes the bundle, so a test that changes
 * the picture is a one-file change (Trevor, 2026-12-04: "we can
 * re-orient if something changes with the tests" and "design in a way that makes that easy").
 */
import raw from '../../../../worker/profile.json' with { type: 'json' };

export interface WorkerProfile {
	image: {
		/** The image rented as it is: Vast.ai's own, cached on many hosts. */
		rent: string;
	};
	bundle: {
		/** Registry and repository CI publishes the bundle to. */
		name: string;
		/** Tag the app fetches: `main` follows each merge. */
		tag: string;
	};
	engine: {
		/** audio.cpp backend on the machine: `vulkan` for the pinned release, `cuda` for a CUDA build. */
		backend: string;
	};
	machine: {
		/** Newest CUDA version the host's driver must support, for the base image. */
		minCuda: number;
		/** Download and upload speed floor in Mbit/s. */
		minDownMbps: number;
		/** Fewest processor cores: stems are encoded on them while the GPU times the words. */
		minCpuCores: number;
		diskGb: number;
		/** How many offers are rented at once; the first one ready is kept and the rest deleted. */
		race: number;
		/** A machine not ready by then is deleted and the next offer tried. */
		startDeadlineSeconds: number;
	};
	/** GPU tiers the host picks from: `budget` and `fast` at least. */
	tiers: Record<string, GpuTier>;
}

export interface GpuTier {
	/** The provider's GPU names allowed, such as "RTX 4090"; empty for any. */
	gpus: string[];
	minVramGb: number;
	/** Dollars an hour, storage included. */
	maxDollarsPerHour: number;
}

const num = (value: unknown, min: number, max: number): number | null =>
	typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
const text = (value: unknown, pattern: RegExp): string | null => (typeof value === 'string' && pattern.test(value) ? value : null);

/** Checks a profile; throws with the first bad field, so a typo fails CI rather than a night. */
export function parseWorkerProfile(input: unknown): WorkerProfile {
	const o = (input ?? {}) as Record<string, Record<string, unknown>>;
	const image = o.image ?? {};
	const bundle = o.bundle ?? {};
	const engine = o.engine ?? {};
	const machine = o.machine ?? {};
	const fields = {
		'image.rent': text(image.rent, /^[a-z0-9./_-]+(:[A-Za-z0-9_.-]+)?(@sha256:[0-9a-f]{64})?$/),
		'bundle.name': text(bundle.name, /^[a-z0-9.-]+\.[a-z]+(\/[a-z0-9._-]+)+$/),
		'bundle.tag': text(bundle.tag, /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/),
		'engine.backend': text(engine.backend, /^(vulkan|cuda)$/),
		'machine.minCuda': num(machine.minCuda, 10, 20),
		'machine.minDownMbps': num(machine.minDownMbps, 1, 100_000),
		'machine.minCpuCores': num(machine.minCpuCores, 1, 64),
		'machine.diskGb': num(machine.diskGb, 10, 500),
		'machine.race': num(machine.race, 1, 4),
		'machine.startDeadlineSeconds': num(machine.startDeadlineSeconds, 30, 1800)
	};
	const bad = Object.entries(fields).find(([, value]) => value === null);
	if (bad) throw new Error(`worker/profile.json: ${bad[0]} is missing or out of range`);
	const tiers: Record<string, GpuTier> = {};
	for (const [id, t] of Object.entries((o.tiers ?? {}) as Record<string, Record<string, unknown>>)) {
		if (id.startsWith('$')) continue;
		const gpus = Array.isArray(t.gpus) && t.gpus.every((g) => typeof g === 'string' && g.length < 40) ? (t.gpus as string[]) : null;
		const minVramGb = num(t.minVramGb, 1, 200);
		const maxDollarsPerHour = num(t.maxDollarsPerHour, 0.01, 10);
		if (!/^[a-z]{1,16}$/.test(id) || !gpus || minVramGb === null || maxDollarsPerHour === null)
			throw new Error(`worker/profile.json: tier ${id} is missing a field or out of range`);
		tiers[id] = { gpus, minVramGb, maxDollarsPerHour };
	}
	if (!tiers.budget || !tiers.fast) throw new Error('worker/profile.json: tiers needs budget and fast');
	return {
		image: { rent: fields['image.rent']! },
		bundle: { name: fields['bundle.name']!, tag: fields['bundle.tag']! },
		engine: { backend: fields['engine.backend']! },
		machine: {
			minCuda: fields['machine.minCuda']!,
			minDownMbps: fields['machine.minDownMbps']!,
			minCpuCores: fields['machine.minCpuCores']!,
			diskGb: fields['machine.diskGb']!,
			race: Math.round(fields['machine.race']!),
			startDeadlineSeconds: fields['machine.startDeadlineSeconds']!
		},
		tiers
	};
}

export const WORKER_PROFILE: WorkerProfile = parseWorkerProfile(raw);

/** The image to rent: the profile's, or a whole reference given instead (development). */
export function workerImage(profile: WorkerProfile, override?: string): string {
	return override?.trim() || profile.image.rent;
}

/** Where a bundle lives in an OCI registry such as ghcr.io. */
export interface BundleRef {
	registry: string;
	repository: string;
	tag: string;
}

/**
 * The bundle to fetch: the profile's, or `registry/repository:tag` given instead (development).
 * Null when the given one is not such a reference.
 */
export function bundleRef(profile: WorkerProfile, override?: string): BundleRef | null {
	const ref = override?.trim() || `${profile.bundle.name}:${profile.bundle.tag}`;
	const m = /^([a-z0-9.-]+\.[a-z]+)\/([a-z0-9._-]+(?:\/[a-z0-9._-]+)*):([A-Za-z0-9_][A-Za-z0-9_.-]{0,127})$/.exec(ref);
	return m ? { registry: m[1], repository: m[2], tag: m[3] } : null;
}

/** Where the bundle is unpacked on the machine. */
export const WORKER_HOME = '/opt/songbird';
