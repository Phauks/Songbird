/**
 * The room as the server holds it while running: the room state, the guest count and the current
 * problems, and the one way to change and send them. Rules stay in src/lib/core; this file keeps
 * the state, saves it after every change (box/room-file.ts) and publishes it to the screens.
 */
import type { Server } from 'bun';
import { isRoomCode, newRoomCode, type ServerMessage } from '../src/lib/core/room/protocol.ts';
import { addProblem, clearProblems, forAudience, type Audience, type Problem, type ProblemCode } from '../src/lib/core/errors/problems.ts';
import { upgradeRoom, type RoomState } from '../src/lib/core/room/queue.ts';
import { resumeAfterCrash } from '../src/lib/core/errors/recovery.ts';
import { errorText } from './config.ts';
import type { Log } from './log.ts';
import { RoomFile } from './room-file.ts';

const AUDIENCES = ['admin', 'stage', 'guest'] as const;

export class LiveRoom {
	/** One room per server. It survives a restart or a crash: it is saved after every change. */
	room: RoomState;
	/** Phones connected as guests; the stage and admin windows are not counted. */
	listeners = 0;
	/** Problems the room has now, newest first, in the shared model (src/lib/core/errors/problems.ts). */
	problems: Problem[] = [];
	private server: Server<unknown> | null = null;
	private readonly file: RoomFile;

	constructor(
		dataDir: string,
		private readonly log: Log,
		restartedByApp: boolean
	) {
		this.file = new RoomFile(dataDir);
		this.room = this.load(restartedByApp);
	}

	/** Messages go out once the server is listening; prep can report before that. */
	attach(server: Server<unknown>) {
		this.server = server;
	}

	/** Sends a message to every screen in the room. */
	publish(message: ServerMessage) {
		this.server?.publish('room', JSON.stringify(message));
	}

	/** Sends the room to every screen, so counts and addresses stay right. */
	announce() {
		this.publish({ type: 'state', state: this.room, listeners: this.listeners, serverTime: Date.now() });
	}

	/** Changes the room, saves it and tells everyone. */
	set(next: RoomState) {
		this.room = next;
		this.save();
		this.announce();
	}

	save() {
		try {
			this.file.save(this.room);
		} catch (error) {
			const detail = errorText(error);
			this.report(/ENOSPC|space/i.test(detail) ? 'disk-full' : 'unknown', 'room', { detail: `Saving the room failed: ${detail}` });
		}
	}

	/** Marks a clean stop, so the next start does not treat it as a crash. */
	markCleanExit() {
		this.file.markCleanExit();
	}

	report(code: ProblemCode, area: string, extra: Partial<Problem> = {}): Problem {
		const problem: Problem = { id: crypto.randomUUID(), code, at: Date.now(), ...extra };
		this.problems = addProblem(this.problems, problem);
		this.log.problem(problem, area);
		this.sendProblems();
		return problem;
	}

	clearProblems(match: Parameters<typeof clearProblems>[1]) {
		const before = this.problems.length;
		this.problems = clearProblems(this.problems, match);
		if (this.problems.length !== before) this.sendProblems();
	}

	problemsMessage(audience: Audience): ServerMessage {
		return { type: 'problems', problems: forAudience(this.problems, audience) };
	}

	/** Sends each screen the problems it may see. */
	sendProblems() {
		for (const audience of AUDIENCES) this.server?.publish(`problems:${audience}`, JSON.stringify(this.problemsMessage(audience)));
	}

	/** The saved room, or the copy from before the last save, or a fresh room (src/lib/core/errors/recovery.ts). */
	private load(restartedByApp: boolean): RoomState {
		const loaded = this.file.load((text) => {
			const saved = JSON.parse(text);
			return saved && isRoomCode(saved.code) ? upgradeRoom(saved) : null;
		});
		if (loaded.damaged) this.report('room-reset', 'room', { detail: `The room file could not be read; loaded: ${loaded.from}.` });
		if (!loaded.state) return upgradeRoom({ code: newRoomCode() });
		if (!loaded.uncleanExit) return loaded.state;
		this.report(restartedByApp ? 'server-restarted' : 'room-restored', 'room', {
			detail: `The last run did not stop cleanly; loaded: ${loaded.from}.`
		});
		return resumeAfterCrash(loaded.state, Date.now());
	}
}
