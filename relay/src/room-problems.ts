/**
 * The room's problems (src/lib/core/errors/problems.ts): kept in the room's storage, written to
 * the room's log, and sent to each screen as far as its role may see them (`forAudience`). Also
 * the host screen's alerts (src/lib/ui/AlertsMenu.svelte):
 *
 *   POST /api/problems {action: 'retry', id}     tries again: a song problem gets its song
 *        prepared again (every song, for a shared cause like no GPU machine); others clear
 *   POST /api/problems {action: 'dismiss', id}   hides a warning or a note
 *   POST /api/problems {action: 'retry-failed'}  tries every failed song again
 */
import { problemsToRetry } from '../../src/lib/core/errors/alerts.ts';
import { addProblem, clearProblems, describe as describeProblem, forAudience, type Problem, type ProblemCode } from '../../src/lib/core/errors/problems.ts';
import type { Role } from '../../src/lib/core/room/protocol.ts';
import type { RoomLog } from './room-log.ts';

export interface ProblemsOptions {
	storage: Pick<DurableObjectStorage, 'get' | 'put'>;
	/** Sends each screen its own message by its role (RoomScreens.sendByRole). */
	sendByRole: (messageFor: (role: Role) => { type: 'problems'; problems: Problem[] }) => void;
	log: () => RoomLog;
}

export class RoomProblems {
	/** The room's problems, read once per wake. */
	#list: Problem[] | null = null;

	constructor(private readonly o: ProblemsOptions) {}

	async load(): Promise<Problem[]> {
		this.#list ??= (await this.o.storage.get<Problem[]>('problems')) ?? [];
		return this.#list;
	}

	/** The problems one screen may see. */
	async messageFor(role: Role): Promise<{ type: 'problems'; problems: Problem[] }> {
		return { type: 'problems', problems: forAudience(await this.load(), role) };
	}

	async report(code: ProblemCode, extra: Partial<Problem> = {}): Promise<void> {
		const problem: Problem = { id: crypto.randomUUID(), code, at: Date.now(), ...extra };
		this.o.log().problem(problem, 'room');
		await this.change((list) => addProblem(list, problem));
	}

	/** Clears the problems of one song, one code or one id. */
	clear(which: Parameters<typeof clearProblems>[1]): Promise<void> {
		return this.change((list) => clearProblems(list, which));
	}

	/** Changes the problems and sends each screen the ones it may see. */
	async change(change: (list: Problem[]) => Problem[]): Promise<void> {
		const before = await this.load();
		const next = change(before);
		if (next === before || (next.length === before.length && next.every((p, i) => p === before[i]))) return;
		this.#list = next;
		await this.o.storage.put('problems', next);
		this.o.sendByRole((role) => ({ type: 'problems', problems: forAudience(next, role) }));
	}

	/** Forgets what this wake read (a new room starts). */
	forget(): void {
		this.#list = null;
	}

	/** The alerts' buttons, host only. `retry` prepares a song again. */
	async handle(request: Request, isHost: () => Promise<boolean>, retry: (songIds: string[]) => Promise<void>): Promise<Response> {
		if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
		if (!(await isHost())) return Response.json({ error: 'host-only' }, { status: 403 });
		const { action, id } = (await request.json().catch(() => ({}))) as { action?: unknown; id?: unknown };
		const list = await this.load();
		if (action === 'dismiss') {
			const problem = list.find((item) => item.id === id);
			if (!problem || describeProblem(problem.code).severity === 'error') return Response.json({ error: 'not-dismissable' }, { status: 409 });
			await this.clear({ id: problem.id });
			return Response.json({ ok: true });
		}
		const targets = action === 'retry' && typeof id === 'string' ? problemsToRetry(list, id) : action === 'retry-failed' ? list.filter((item) => item.songId) : null;
		if (!targets) return Response.json({ error: 'bad-request' }, { status: 400 });
		const ids = new Set(targets.map((problem) => problem.id));
		await retry(targets.flatMap((problem) => (problem.songId ? [problem.songId] : [])));
		await this.change((all) => all.filter((problem) => !ids.has(problem.id)));
		return Response.json({ ok: true });
	}
}
