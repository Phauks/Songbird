/**
 * Talking to a rented machine's worker from the night's room (plan step 4,
 * https://claude.ai/artifact/2ERg9XPKdT5xdcpAhNU27r). A Durable Object cannot open a connection to
 * the machine, so the machine connects out to the room (processor/src/tunnel.rs) and the room
 * sends its requests down that socket; the worker answers each one as it would over HTTP.
 *
 *   room -> worker   {"id", "method", "path", "headers"?, "body"?}
 *   worker -> room   {"id", "status", "headers"}, then binary messages (the id as a big-endian
 *                    u32, then up to 1 MiB of the body), then {"id", "end": true};
 *                    or {"id", "error"} when the answer broke off.
 *
 * `MachineLink` is one machine's end: the worker's whole-song API (processor/src/remote.rs), with
 * the same calls the desktop room server made over its locked link (box/gpu-link.ts).
 */
import type { JobSpec, WorkerBoard } from '../../src/lib/core/prep/gpu-jobs.ts';
import type { FactPickAsk } from '../../src/lib/core/ports.ts';

/** The worker refused (an HTTP status) or could not be reached (`status` null). */
export class WorkerError extends Error {
	constructor(
		message: string,
		readonly status: number | null
	) {
		super(message);
	}
}

/** One answer from the worker, its body still arriving. */
export interface WorkerAnswer {
	status: number;
	headers: Record<string, string>;
	body: ReadableStream<Uint8Array>;
}

/** What song prep asks of a worker (relay/src/prep.ts). */
export interface WorkerApi {
	health(): Promise<unknown>;
	/** Every job; with `after`, waits up to `waitSeconds` for the board to move past that version. */
	jobs(after?: number, waitSeconds?: number): Promise<WorkerBoard>;
	submit(spec: JobSpec): Promise<{ id: string; reordered?: boolean }>;
	remove(id: string): Promise<unknown>;
	search(title: string, artist: string, video?: boolean): Promise<{ found: unknown[] }>;
	/** One of a job's files, as it streams in. Throws a `WorkerError` unless the worker answers 200. */
	file(id: string, name: string, timeoutMs?: number): Promise<WorkerAnswer>;
	/**
	 * Asks the machine's text model (processor/src/text_model.rs) to pick story facts. It waits for
	 * a gap between songs, so it can take minutes; 503 while the model is not ready or songs keep
	 * the GPU busy.
	 */
	facts(ask: FactPickAsk): Promise<{ content: string; model: string; seconds: number }>;
}

/** The socket the link sends on: the machine's, while it is connected. */
export interface LinkSocket {
	send(message: string): void;
}

interface Pending {
	resolve: (answer: WorkerAnswer) => void;
	reject: (error: Error) => void;
	controller?: ReadableStreamDefaultController<Uint8Array>;
	timer: ReturnType<typeof setTimeout>;
	timeoutMs: number;
	what: string;
}

/** How long a file may go without a new part before it is given up (our own choice). */
const BODY_IDLE_MS = 90_000;

export class MachineLink implements WorkerApi {
	#next = 1;
	readonly #pending = new Map<number, Pending>();

	/** `socket` finds the machine's socket now, or null while it is not connected. */
	constructor(private readonly socket: () => LinkSocket | null) {}

	/** Whether the machine is connected now. */
	get connected(): boolean {
		return this.socket() !== null;
	}

	/** A request to the worker; resolves when its answer starts. */
	request(method: string, path: string, options: { body?: unknown; headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<WorkerAnswer> {
		const socket = this.socket();
		const what = `${method} ${path}`;
		if (!socket) return Promise.reject(new WorkerError(`the machine is not connected (${what})`, null));
		const id = this.#next;
		this.#next = this.#next >= 0x7fffffff ? 1 : this.#next + 1;
		const timeoutMs = options.timeoutMs ?? 20_000;
		return new Promise<WorkerAnswer>((resolve, reject) => {
			const timer = setTimeout(() => this.#fail(id, new WorkerError(`the worker did not answer ${what} in ${Math.round(timeoutMs / 1000)} s`, null)), timeoutMs);
			this.#pending.set(id, { resolve, reject, timer, timeoutMs, what });
			try {
				socket.send(
					JSON.stringify({
						id,
						method,
						path,
						...(options.headers ? { headers: options.headers } : {}),
						...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
					})
				);
			} catch (error) {
				this.#fail(id, new WorkerError(`the machine's socket closed (${String(error)})`, null));
			}
		});
	}

	/** A message from the machine's socket. */
	received(message: string | ArrayBuffer): void {
		if (typeof message !== 'string') {
			if (message.byteLength < 4) return;
			const id = new DataView(message).getUint32(0);
			const pending = this.#pending.get(id);
			if (!pending?.controller) return;
			pending.controller.enqueue(new Uint8Array(message, 4));
			this.#rearm(id, pending, BODY_IDLE_MS);
			return;
		}
		if (message === 'ping' || message === 'pong') return;
		let parsed: { id?: unknown; status?: unknown; headers?: unknown; end?: unknown; error?: unknown };
		try {
			parsed = JSON.parse(message);
		} catch {
			return;
		}
		if (typeof parsed.id !== 'number') return;
		const id = parsed.id;
		const pending = this.#pending.get(id);
		if (!pending) return;
		if (typeof parsed.error === 'string') return this.#fail(id, new WorkerError(`${pending.what}: ${parsed.error}`, null));
		if (parsed.end === true) {
			clearTimeout(pending.timer);
			this.#pending.delete(id);
			pending.controller?.close();
			return;
		}
		if (typeof parsed.status === 'number' && !pending.controller) {
			const headers = parsed.headers && typeof parsed.headers === 'object' ? (parsed.headers as Record<string, string>) : {};
			const body = new ReadableStream<Uint8Array>({
				start: (controller) => {
					pending.controller = controller;
				},
				cancel: () => {
					clearTimeout(pending.timer);
					this.#pending.delete(id);
				}
			});
			this.#rearm(id, pending, BODY_IDLE_MS);
			pending.resolve({ status: parsed.status, headers, body });
		}
	}

	/** The machine's socket closed: every request still open fails. */
	closed(why = 'the machine disconnected'): void {
		for (const id of [...this.#pending.keys()]) this.#fail(id, new WorkerError(why, null));
	}

	#rearm(id: number, pending: Pending, ms: number) {
		clearTimeout(pending.timer);
		pending.timer = setTimeout(() => this.#fail(id, new WorkerError(`${pending.what} stopped arriving`, null)), ms);
	}

	#fail(id: number, error: Error) {
		const pending = this.#pending.get(id);
		if (!pending) return;
		clearTimeout(pending.timer);
		this.#pending.delete(id);
		if (pending.controller) {
			try {
				pending.controller.error(error);
			} catch {
				// The reader already let go.
			}
		} else pending.reject(error);
	}

	async #json<T>(method: string, path: string, body?: unknown, timeoutMs = 20_000): Promise<T> {
		const answer = await this.request(method, path, { body, timeoutMs });
		const text = await new Response(answer.body).text();
		let parsed: unknown;
		try {
			parsed = JSON.parse(text);
		} catch {
			throw new WorkerError(`the worker answered ${answer.status} with something that is not JSON`, answer.status);
		}
		if (answer.status >= 300) {
			const why = (parsed as { error?: string })?.error ?? `status ${answer.status}`;
			throw new WorkerError(`${method} ${path}: ${why}`, answer.status);
		}
		return parsed as T;
	}

	health(): Promise<unknown> {
		return this.#json('GET', '/health');
	}

	jobs(after?: number, waitSeconds = 25): Promise<WorkerBoard> {
		const query = after === undefined ? '' : `?after=${after}&wait=${waitSeconds}`;
		return this.#json('GET', `/jobs${query}`, undefined, (waitSeconds + 15) * 1000);
	}

	submit(spec: JobSpec): Promise<{ id: string; reordered?: boolean }> {
		return this.#json('POST', '/jobs', spec);
	}

	remove(id: string): Promise<unknown> {
		return this.#json('DELETE', `/jobs/${encodeURIComponent(id)}`);
	}

	search(title: string, artist: string, video = false): Promise<{ found: unknown[] }> {
		return this.#json('POST', '/search', { title, artist, video }, 60_000);
	}

	facts(ask: FactPickAsk): Promise<{ content: string; model: string; seconds: number }> {
		// The worker waits up to 240 s for the GPU (text_model.rs GPU_WAIT), then loads and asks.
		return this.#json('POST', '/facts', ask, 330_000);
	}

	async file(id: string, name: string, timeoutMs = 120_000): Promise<WorkerAnswer> {
		const answer = await this.request('GET', `/jobs/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`, { timeoutMs });
		if (answer.status !== 200) {
			await answer.body.cancel().catch(() => undefined);
			throw new WorkerError(`file ${name} of ${id}: status ${answer.status}`, answer.status);
		}
		return answer;
	}
}
