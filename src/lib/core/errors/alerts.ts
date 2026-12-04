/**
 * The host screen's alerts: the list behind the bell in the top bar (approved queue row mockup,
 * Trevor 2026-12-04: errors go to an alerts spot in the top bar instead of showing in cards,
 * https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu).
 *
 * Each alert is one problem, except that problems with one cause for every song (`shared` in
 * problems.ts, such as no rented GPU machine) become a single alert that lists the songs it holds
 * back, so three waiting songs give one "Songbird can't rent a GPU machine", not three.
 */
import { describe, type Problem, type ProblemCode, type Severity } from './problems.ts';

export interface Alert {
	/** The newest problem's id, so the alert keeps its place in the list as problems come and go. */
	id: string;
	code: ProblemCode;
	severity: Severity;
	/** The newest problem's time. */
	at: number;
	/** The problems it stands for, newest first. */
	problems: Problem[];
	/** The queued songs it holds back, newest problem first. */
	songIds: string[];
	/** The newest problem's cause (problems.ts `cause`), for words that depend on it. */
	cause?: string;
}

const ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** The alerts to list, errors first, then newest first. */
export function alertsFrom(problems: readonly Problem[]): Alert[] {
	const alerts: Alert[] = [];
	const byCode = new Map<ProblemCode, Alert>();
	const newestFirst = [...problems].sort((a, b) => b.at - a.at);
	for (const problem of newestFirst) {
		const info = describe(problem.code);
		const existing = info.shared ? byCode.get(problem.code) : undefined;
		if (existing) {
			existing.problems.push(problem);
			if (problem.songId && !existing.songIds.includes(problem.songId)) existing.songIds.push(problem.songId);
			continue;
		}
		const alert: Alert = {
			id: problem.id,
			code: problem.code,
			severity: info.severity,
			at: problem.at,
			problems: [problem],
			songIds: problem.songId ? [problem.songId] : [],
			...(problem.cause ? { cause: problem.cause } : {})
		};
		alerts.push(alert);
		if (info.shared) byCode.set(problem.code, alert);
	}
	return alerts.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || b.at - a.at);
}

/** How many alerts the bell counts: the ones that need the host (errors and warnings). */
export function alertCount(alerts: readonly Alert[]): number {
	return alerts.filter((alert) => alert.severity !== 'info').length;
}

/** The most serious alert about one queued song, for the "Not ready" pill on its row. */
export function alertForSong(alerts: readonly Alert[], songId: string): Alert | null {
	return alerts.find((alert) => alert.severity !== 'info' && alert.songIds.includes(songId)) ?? null;
}

/**
 * The problems one "Try again" covers: the problem itself, or for a shared cause every problem
 * with that code, since the alert stands for all of them. Empty when the id is unknown.
 */
export function problemsToRetry(problems: readonly Problem[], id: string): Problem[] {
	const problem = problems.find((item) => item.id === id);
	if (!problem) return [];
	return describe(problem.code).shared ? problems.filter((item) => item.code === problem.code) : [problem];
}
