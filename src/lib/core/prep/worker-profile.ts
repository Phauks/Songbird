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
		/** GitHub repository whose releases carry the bundle, as `owner/name`. */
		repo: string;
		/** The bundle's file name on each release; `<asset>.sha256` sits beside it. */
		asset: string;
		/** Prerelease CI updates on each merge to main, for versions not released yet. */
		devTag: string;
	};
	engine: {
		/** audio.cpp backend on the machine: `cuda` for its CUDA build, `vulkan` for the pinned release. */
		backend: string;
	};
	worker: {
		/** YouTube downloads at the same time on one machine. */
		downloadsAtOnce: number;
		/** A YouTube video id the worker reads at start; a machine YouTube refuses is never kept. */
		youtubeCheck: string;
		/** The text model that picks story facts (processor/engine.toml `[text_models]`); empty for none. */
		textModel: string;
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
		/** One more machine is rented if none is ready this long after the start began. */
		raceExtraAfterSeconds: number;
		/** A machine not ready by then is deleted and the next offer tried. */
		startDeadlineSeconds: number;
		/** A machine that has not said hello by then is deleted and the next offer tried (src/lib/core/prep/machine-report.ts). */
		helloSeconds: number;
		/** Most a host may charge for data into the machine, in $/GB; preferred ones are exempt. */
		maxDataInDollarsPerGb: number;
		/** GPU names never rented. */
		excludeGpus: string[];
		/** The provider's host ids never rented. */
		avoidHosts: string[];
		/** Days a host is skipped after its machine failed, started slowly or was refused by YouTube. */
		avoidHostDays: number;
	};
	/** The cards the host can allow one by one, newest series first. */
	cards: GpuCard[];
	/** GPU tiers the host picks from: `budget` and `fast` at least. */
	tiers: Record<string, GpuTier>;
}

export interface GpuCard {
	/** As the provider writes it, such as "RTX 4060 Ti". */
	name: string;
	/** The RTX series: 50, 40, 30 or 20. */
	series: number;
	/** How many times faster than an RTX 3060 at separating a whole song; null when not measured. */
	speedVs3060: number | null;
}

export interface GpuTier {
	/** The provider's GPU names allowed, such as "RTX 4090"; empty for any. */
	gpus: string[];
	minVramGb: number;
	/** Dollars an hour, storage included. */
	maxDollarsPerHour: number;
	/** Songs separated on the GPU at the same time. */
	songsAtOnce: number;
	/** The provider's machine ids tried first, in order, when for rent. */
	preferredMachines: string[];
	/** Then other machines of these hosts, in order. */
	preferredHosts: string[];
}

/** A list of the provider's ids (numbers or text); null when it is anything else. */
function ids(value: unknown): string[] | null {
	const list = value ?? [];
	return Array.isArray(list) && list.length <= 100 && list.every((id) => (typeof id === 'number' || typeof id === 'string') && /^[0-9A-Za-z_-]{1,32}$/.test(String(id)))
		? list.map(String)
		: null;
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
	const worker = o.worker ?? {};
	const fields = {
		'image.rent': text(image.rent, /^[a-z0-9./_-]+(:[A-Za-z0-9_.-]+)?(@sha256:[0-9a-f]{64})?$/),
		'bundle.repo': text(bundle.repo, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
		'bundle.asset': text(bundle.asset, /^[A-Za-z0-9_.-]+$/),
		'bundle.devTag': text(bundle.devTag, /^[A-Za-z0-9_.-]+$/),
		'engine.backend': text(engine.backend, /^(vulkan|cuda)$/),
		'worker.downloadsAtOnce': num(worker.downloadsAtOnce, 1, 8),
		'worker.youtubeCheck': text(worker.youtubeCheck, /^[A-Za-z0-9_-]{11}$/),
		'worker.textModel': text(worker.textModel, /^([a-z0-9][a-z0-9.-]{0,39})?$/),
		'machine.minCuda': num(machine.minCuda, 10, 20),
		'machine.minDownMbps': num(machine.minDownMbps, 1, 100_000),
		'machine.minCpuCores': num(machine.minCpuCores, 1, 64),
		'machine.diskGb': num(machine.diskGb, 10, 500),
		'machine.race': num(machine.race, 1, 4),
		'machine.raceExtraAfterSeconds': num(machine.raceExtraAfterSeconds, 10, 1800),
		'machine.startDeadlineSeconds': num(machine.startDeadlineSeconds, 30, 1800),
		'machine.helloSeconds': num(machine.helloSeconds, 20, 1800),
		'machine.maxDataInDollarsPerGb': num(machine.maxDataInDollarsPerGb, 0, 1),
		'machine.avoidHostDays': num(machine.avoidHostDays, 0, 365)
	};
	const avoidHosts = ids(machine.avoidHosts);
	if (!avoidHosts) throw new Error('worker/profile.json: machine.avoidHosts must be a list of host ids');
	const excludeGpus = machine.excludeGpus ?? [];
	if (!Array.isArray(excludeGpus) || !excludeGpus.every((g) => typeof g === 'string' && g.length < 40))
		throw new Error('worker/profile.json: machine.excludeGpus must be a list of GPU names');
	const bad = Object.entries(fields).find(([, value]) => value === null);
	if (bad) throw new Error(`worker/profile.json: ${bad[0]} is missing or out of range`);
	const tiers: Record<string, GpuTier> = {};
	for (const [id, t] of Object.entries((o.tiers ?? {}) as Record<string, Record<string, unknown>>)) {
		if (id.startsWith('$')) continue;
		const gpus = Array.isArray(t.gpus) && t.gpus.every((g) => typeof g === 'string' && g.length < 40) ? (t.gpus as string[]) : null;
		const minVramGb = num(t.minVramGb, 1, 200);
		const maxDollarsPerHour = num(t.maxDollarsPerHour, 0.01, 10);
		const songsAtOnce = num(t.songsAtOnce, 1, 8);
		const preferredMachines = ids(t.preferredMachines);
		const preferredHosts = ids(t.preferredHosts);
		if (!/^[a-z]{1,16}$/.test(id) || !gpus || minVramGb === null || maxDollarsPerHour === null || songsAtOnce === null)
			throw new Error(`worker/profile.json: tier ${id} is missing a field or out of range`);
		if (!preferredMachines || !preferredHosts) throw new Error(`worker/profile.json: tier ${id} preferredMachines and preferredHosts must be lists of ids`);
		tiers[id] = { gpus, minVramGb, maxDollarsPerHour, songsAtOnce: Math.round(songsAtOnce), preferredMachines, preferredHosts };
	}
	if (!tiers.budget || !tiers.fast) throw new Error('worker/profile.json: tiers needs budget and fast');
	const cardList = (o.cards as { list?: unknown } | undefined)?.list;
	if (!Array.isArray(cardList) || !cardList.length) throw new Error('worker/profile.json: cards.list must list the cards');
	const cards = cardList.map((c, i): GpuCard => {
		const card = (c ?? {}) as Record<string, unknown>;
		const name = text(card.name, /^[A-Za-z0-9 ]{2,39}$/);
		const series = num(card.series, 10, 99);
		const speed = card.speedVs3060 === null ? null : num(card.speedVs3060, 0.05, 50);
		if (!name || series === null || speed === undefined || (card.speedVs3060 !== null && speed === null))
			throw new Error(`worker/profile.json: card ${i + 1} needs a name, a series and speedVs3060 (a number or null)`);
		return { name, series: Math.round(series), speedVs3060: speed };
	});
	return {
		image: { rent: fields['image.rent']! },
		bundle: { repo: fields['bundle.repo']!, asset: fields['bundle.asset']!, devTag: fields['bundle.devTag']! },
		engine: { backend: fields['engine.backend']! },
		worker: { downloadsAtOnce: Math.round(fields['worker.downloadsAtOnce']!), youtubeCheck: fields['worker.youtubeCheck']!, textModel: fields['worker.textModel']! },
		machine: {
			minCuda: fields['machine.minCuda']!,
			minDownMbps: fields['machine.minDownMbps']!,
			minCpuCores: fields['machine.minCpuCores']!,
			diskGb: fields['machine.diskGb']!,
			race: Math.round(fields['machine.race']!),
			raceExtraAfterSeconds: fields['machine.raceExtraAfterSeconds']!,
			startDeadlineSeconds: fields['machine.startDeadlineSeconds']!,
			helloSeconds: fields['machine.helloSeconds']!,
			maxDataInDollarsPerGb: fields['machine.maxDataInDollarsPerGb']!,
			excludeGpus: excludeGpus as string[],
			avoidHosts,
			avoidHostDays: fields['machine.avoidHostDays']!
		},
		cards,
		tiers
	};
}

export const WORKER_PROFILE: WorkerProfile = parseWorkerProfile(raw);

/** The image to rent: the profile's, or a whole reference given instead (development). */
export function workerImage(profile: WorkerProfile, override?: string): string {
	return override?.trim() || profile.image.rent;
}

/**
 * Where to look for the bundle, in order: a whole https address given instead (development), or
 * the release matching this app's version and then the rolling development prerelease. Empty when
 * the given address is not https.
 */
export function bundleUrls(profile: WorkerProfile, version: string, override?: string): string[] {
	const given = override?.trim();
	if (given) return /^https:\/\/[^\s'"\\]+$/.test(given) ? [given] : [];
	const base = `https://github.com/${profile.bundle.repo}/releases/download`;
	return [`${base}/v${version}/${profile.bundle.asset}`, `${base}/${profile.bundle.devTag}/${profile.bundle.asset}`];
}

/** Where the bundle is unpacked on the machine. */
export const WORKER_HOME = '/opt/songbird';
