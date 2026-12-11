/**
 * What the Settings About section shows about the running build (Trevor, 2026-12-05: "in settings,
 * add an about section that shows the build info, such as when it was built"). The build stamps
 * the time and the git commit in at `vp build` (vite.config.ts, `__SONGBIRD_BUILD__`); the page
 * and the relay Worker ship together, so the page's build is the relay's too.
 *
 * The room-code page shows the same build (Trevor, 2026-12-11: "Build info should appear on the
 * first page, the join page"). The relay writes that page itself, outside the build, so the build
 * also saves its stamp as a file among the pages (`BUILD_INFO_PATH`) and the relay reads it
 * (relay/src/build-info.ts).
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

/** Where the build saves its stamp among the built pages, for the relay's room-code page. */
export const BUILD_INFO_PATH = '/build-info.json';

/**
 * The stamp read back from that file, or null when it is not a stamp. A missing file is answered
 * with the app's page instead (relay/wrangler.jsonc, `not_found_handling`), so anything can arrive here.
 */
export function readBuildInfo(value: unknown): BuildInfo | null {
	if (typeof value !== 'object' || value === null) return null;
	const { version, builtAt, commit } = value as Record<string, unknown>;
	if (typeof version !== 'string' || !version || typeof builtAt !== 'string' || typeof commit !== 'string') return null;
	return { version, builtAt, commit };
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

/**
 * The build time written out in UTC, such as "Dec 11, 2026, 1:30 AM UTC": what a page with no
 * script shows. A page with script shows the same moment in the device's own time zone.
 */
export function builtTextUtc(date: Date, locale: string): string {
	return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' }).format(date);
}
