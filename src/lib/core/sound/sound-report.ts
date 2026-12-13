/**
 * A sound report: what one device that plays the song (a Soundstage, or a host screen with the
 * song on) knows about its own sound, sent to the room so a device with no way to show it (a
 * screen across the room) can still be checked. The room writes each report to its log, which the
 * host's diagnostics file shows and the relay's own logs keep (relay/src/room.ts `note`). Thread
 * "Fix no sound on Fire TV Soundstage" (2026-12-13): a Silk browser loaded the song and turned
 * its sound on, yet played nothing, and nothing on the page said why.
 *
 * A report is a flat record of short values; nothing in it names a person or a song.
 */

/** Values a report may hold. */
export type ReportValue = string | number | boolean | null;
export type SoundReport = Record<string, ReportValue>;

/** Most fields in one report, and longest text in one field: our own bounds, to keep log lines short. */
export const MAX_REPORT_FIELDS = 24;
export const MAX_REPORT_TEXT = 200;

/**
 * Most reports kept from one device a minute. Our own choice: a device reports on each change of
 * its sound and every 10 s while a song plays (song-sound.svelte.ts), about 6 a minute.
 */
export const SOUND_REPORTS_PER_MINUTE = 12;

/** The report in a socket message `{ type: 'soundReport', report }`, checked, or null. */
export function parseSoundReport(text: string): SoundReport | null {
	return parseFlatReport(text, 'soundReport');
}

/**
 * The flat report in a socket message `{ type, report }` of the given type, checked, or null. Also
 * reads frame reports (core/stage/frame-health.ts).
 */
export function parseFlatReport(text: string, type: string): SoundReport | null {
	let message: unknown;
	try {
		message = JSON.parse(text);
	} catch {
		return null;
	}
	if (!message || typeof message !== 'object' || (message as { type?: unknown }).type !== type) return null;
	const report = (message as { report?: unknown }).report;
	if (!report || typeof report !== 'object' || Array.isArray(report)) return null;
	const entries = Object.entries(report as Record<string, unknown>);
	if (entries.length === 0 || entries.length > MAX_REPORT_FIELDS) return null;
	const out: SoundReport = {};
	for (const [key, value] of entries) {
		if (!/^[a-zA-Z][a-zA-Z0-9]{0,31}$/.test(key)) return null;
		if (value === null || typeof value === 'boolean') out[key] = value;
		else if (typeof value === 'number') out[key] = Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;
		else if (typeof value === 'string') out[key] = value.slice(0, MAX_REPORT_TEXT);
		else return null;
	}
	return out;
}

/**
 * Whether one more report from a device is kept now, given when its last ones were kept (ms,
 * oldest first). Keeps `times` to the last minute and adds `now` when it says yes.
 */
export function reportAllowed(times: number[], now: number, perMinute = SOUND_REPORTS_PER_MINUTE): boolean {
	while (times.length && times[0] <= now - 60_000) times.shift();
	if (times.length >= perMinute) return false;
	times.push(now);
	return true;
}

/** A level in dBFS from a peak sample value (0 to 1), floored at -120 for silence. */
export function peakDb(peak: number): number {
	return peak > 0 ? Math.max(-120, Math.round(20 * Math.log10(peak) * 10) / 10) : -120;
}

/** The socket message that carries a report. */
export interface SoundReportMessage {
	type: 'soundReport';
	report: SoundReport;
}
