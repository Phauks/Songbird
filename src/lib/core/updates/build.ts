/**
 * What the Settings About section shows about the running build (Trevor, 2026-12-05: "in settings,
 * add an about section that shows the build info, such as when it was built"). The build stamps
 * the time and the git commit in at `vp build` (vite.config.ts, `__SONGBIRD_BUILD__`); the page
 * and the relay Worker ship together, so the page's build is the relay's too.
 */
import { REPORT_REPO } from '../errors/report.ts';

export interface BuildInfo {
	/** APP_VERSION when it was built. */
	version: string;
	/** When it was built, as an ISO 8601 time; empty when unknown. */
	builtAt: string;
	/** The git commit it was built from; empty when the build ran outside a git checkout. */
	commit: string;
}

/** The commit cut to the first 7 characters, the way GitHub shows commits; empty stays empty. */
export function shortCommit(commit: string): string {
	return /^[0-9a-f]{7,64}$/i.test(commit) ? commit.slice(0, 7).toLowerCase() : '';
}

/** The commit's page on GitHub, or null when the commit is unknown. */
export function commitLink(commit: string): string | null {
	return /^[0-9a-f]{7,64}$/i.test(commit) ? `https://github.com/${REPORT_REPO}/commit/${commit.toLowerCase()}` : null;
}

/** The build time as a Date, or null when it is missing or not a time. */
export function builtDate(info: Pick<BuildInfo, 'builtAt'>): Date | null {
	if (!info.builtAt) return null;
	const date = new Date(info.builtAt);
	return Number.isNaN(date.getTime()) ? null : date;
}
