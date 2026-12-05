/**
 * What a rented machine tells its room while it starts, before its worker is up.
 *
 * The start script (relay/src/vast.ts) posts short text reports to the room at the machine's own
 * address, with the token it was rented with:
 * - `hello` first of all, with what nvidia-smi sees, one GPU a line:
 *   `name, memory.total MiB, memory.used MiB, utilization.gpu %`, then the machine as it sees
 *   itself, one `sys <name> <value>` line each (processor, cores, memory, driver, CUDA, free disk,
 *   kernel and system), for the exported console (Trevor, 2026-12-05: "a snapshot of the hardware
 *   of the device, not just the name of the device, but also cpu, ram, etc."). Trevor (2026-12-04) asked for
 *   "a really, really simple thing ... to check if they would stall from the get-go". A machine
 *   that never says hello, sees no GPU, the wrong GPU or a GPU someone else is using is dropped
 *   and the next offer rented.
 * - `step <name> [bytes total]` as each start-up step begins, and every 2 s while the Songbird
 *   download runs, so the host can follow the start-up.
 */

/** Start-up steps the start script reports, in order. */
export const START_STEPS = ['bundle', 'tools', 'models', 'worker'] as const;
export type StartStep = (typeof START_STEPS)[number];

/** One GPU as nvidia-smi sees it. */
export interface HelloGpu {
	name: string;
	totalGb: number;
	usedGb: number;
	busyPercent: number;
}

/**
 * The machine as it sees itself at hello. Memory is what /proc/meminfo shows, which in a
 * container is the whole machine's (https://docs.docker.com/engine/containers/resource_constraints/);
 * the listing's own share is in the rental's specs.
 */
export interface MachineSystem {
	cpu?: string;
	/** Cores the container may use (nproc). */
	cores?: number;
	ramGb?: number;
	driver?: string;
	cuda?: string;
	/** Free space where Songbird works (/tmp). */
	diskFreeGb?: number;
	kernel?: string;
	os?: string;
}

export type MachineReport =
	| { kind: 'hello'; gpus: HelloGpu[]; system?: MachineSystem; error?: string }
	| { kind: 'step'; step: StartStep; bytes?: number; total?: number };

/** Reports are short; anything longer is refused. */
export const MAX_REPORT_BYTES = 4096;

const MIB_PER_GB = 1024;

/** Reads one report, or null when it is not one. */
export function parseMachineReport(text: string): MachineReport | null {
	if (text.length > MAX_REPORT_BYTES) return null;
	const [first = '', ...rest] = text.trim().split('\n');
	const head = first.trim().split(/\s+/);
	if (head[0] === 'hello' && head.length === 1) {
		const gpus: HelloGpu[] = [];
		const other: string[] = [];
		const system: MachineSystem = {};
		for (const line of rest) {
			if (/^sys\s/.test(line.trim())) {
				readSystemLine(line.trim(), system);
				continue;
			}
			const gpu = parseGpuLine(line);
			if (gpu) gpus.push(gpu);
			else if (line.trim()) other.push(line.trim());
		}
		const sys = Object.keys(system).length ? { system } : {};
		return gpus.length || !other.length ? { kind: 'hello', gpus, ...sys } : { kind: 'hello', gpus, ...sys, error: other.join(' ').slice(0, 300) };
	}
	if (head[0] === 'step' && (START_STEPS as readonly string[]).includes(head[1] ?? '')) {
		const step = head[1] as StartStep;
		const bytes = count(head[2]);
		const total = count(head[3]);
		return bytes === undefined ? { kind: 'step', step } : { kind: 'step', step, bytes, ...(total ? { total } : {}) };
	}
	return null;
}

const KB_PER_GB = 1024 * 1024;

/** `sys cpu AMD EPYC 9755 128-Core Processor`, `sys ram 115975304` (kB) and so on; an empty or unknown one is skipped. */
function readSystemLine(line: string, system: MachineSystem): void {
	const [, name = '', value = ''] = /^sys\s+(\S+)\s*(.*)$/.exec(line) ?? [];
	const text = value.trim().slice(0, 120);
	if (!text) return;
	const kb = count(text);
	switch (name) {
		case 'cpu':
			system.cpu = text;
			break;
		case 'cores':
			if (kb) system.cores = kb;
			break;
		case 'ram':
			if (kb) system.ramGb = Math.round((kb / KB_PER_GB) * 10) / 10;
			break;
		case 'disk':
			if (kb !== undefined) system.diskFreeGb = Math.round((kb / KB_PER_GB) * 10) / 10;
			break;
		case 'driver':
		case 'cuda':
		case 'kernel':
		case 'os':
			system[name] = text;
			break;
	}
}

function count(text: string | undefined): number | undefined {
	if (!text || !/^\d{1,13}$/.test(text)) return undefined;
	return Number(text);
}

/** `NVIDIA GeForce RTX 4090, 24564, 1, 0` (nvidia-smi --format=csv,noheader,nounits). */
function parseGpuLine(line: string): HelloGpu | null {
	const parts = line.split(',').map((part) => part.trim());
	if (parts.length !== 4 || !parts[0]) return null;
	const [total, used, busy] = parts.slice(1).map(Number);
	if (![total, used, busy].every((n) => n !== undefined && Number.isFinite(n) && n >= 0)) return null;
	return { name: parts[0].slice(0, 80), totalGb: total! / MIB_PER_GB, usedGb: used! / MIB_PER_GB, busyPercent: busy! };
}

/** Why a hello means the machine will not do: no GPU, not the one rented, too small, or in use. */
export type HelloProblem = 'no-gpu' | 'wrong-gpu' | 'small-gpu' | 'gpu-busy';

/**
 * Memory or work on the GPU before Songbird runs means someone else is using it. A fresh
 * container's GPU shows a few MiB used and 0% (our own assumption; the limits leave room).
 */
export const BUSY_USED_GB = 1;
export const BUSY_PERCENT = 30;

/** What is wrong with a machine from its hello, or null when it looks right. */
export function helloProblem(report: Extract<MachineReport, { kind: 'hello' }>, rentedGpu: string, minVramGb: number): HelloProblem | null {
	const gpus = report.gpus;
	if (!gpus.length) return 'no-gpu';
	// Names differ between the provider and the driver ("RTX 4090" and "NVIDIA GeForce RTX 4090",
	// "Q RTX 8000" and "Quadro RTX 8000"), so only the model number is compared.
	const model = /\d{3,4}/.exec(rentedGpu)?.[0];
	const mine = model ? gpus.filter((gpu) => gpu.name.includes(model)) : gpus;
	if (!mine.length) return 'wrong-gpu';
	if (mine.every((gpu) => gpu.totalGb < minVramGb * 0.9)) return 'small-gpu';
	if (mine.every((gpu) => gpu.usedGb > BUSY_USED_GB || gpu.busyPercent > BUSY_PERCENT)) return 'gpu-busy';
	return null;
}

/** Whether a machine rented at `startedAt` is past its time to say hello. */
export function missedHello(machine: { startedAt: number; helloAt?: number }, now: number, helloSeconds: number): boolean {
	return machine.helloAt === undefined && now - machine.startedAt > helloSeconds * 1000;
}

/** The share of the Songbird download done, 0 to 1, when its size is known. */
export function downloadShare(step: { bytes?: number; total?: number }): number | null {
	if (step.bytes === undefined || !step.total) return null;
	return Math.min(1, step.bytes / step.total);
}
