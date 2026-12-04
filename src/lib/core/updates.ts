/**
 * What the admin Updates card shows (approved mockup, 2026-12-03, project files
 * `songbird/screens/updates/admin-updates.png`), from what the desktop app's updater reports
 * (`update_status` in src-tauri/src/updates.rs, docs/releasing.md).
 *
 * Trevor (2026-12-03): nothing installs without the host choosing it; the Update button is only
 * offered between songs; "Install updates by itself" (off to start) installs when Songbird closes.
 */

export interface UpdateSettings {
	/** "Look for updates when Songbird opens", on to start. */
	checkOnOpen: boolean;
	/** "Install updates by itself", off to start: download in the background, install on close. */
	installByItself: boolean;
}

export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'preparing' | 'readyOnClose' | 'restarting';

export interface NewVersion {
	version: string;
	/** The GitHub Release's notes, as written. */
	notes: string | null;
	/** RFC 3339. */
	date: string | null;
}

/** What the desktop app reports. */
export interface UpdateStatus {
	/** False in builds without the updater (development and test builds). */
	canUpdate: boolean;
	current: string;
	settings: UpdateSettings;
	phase: UpdatePhase;
	/** When the last check finished, in milliseconds since 1970. */
	checkedAt: number | null;
	newer: NewVersion | null;
	downloaded: number;
	total: number | null;
	error: string | null;
}

export type UpdateCard =
	| { kind: 'unavailable' }
	| { kind: 'checking' }
	| { kind: 'upToDate'; checkedAt: number | null }
	| {
			kind: 'available';
			version: string;
			notes: string[];
			date: string | null;
			/** False while a song is on stage: "Finish this song first". */
			canInstall: boolean;
			/** Download size, when the last download attempt learned it. */
			megabytes: number | null;
	  }
	| { kind: 'downloading'; version: string; doneMb: number; totalMb: number | null; share: number | null }
	| { kind: 'readyOnClose'; version: string }
	| { kind: 'restarting'; version: string };

/** Turns the updater's report into what the card shows. */
export function updateCard(status: UpdateStatus, songOnStage: boolean): UpdateCard {
	if (!status.canUpdate) return { kind: 'unavailable' };
	const newer = status.newer;
	switch (status.phase) {
		case 'restarting':
			return { kind: 'restarting', version: newer?.version ?? status.current };
		case 'downloading':
			return {
				kind: 'downloading',
				version: newer?.version ?? '',
				doneMb: megabytes(status.downloaded),
				totalMb: status.total ? megabytes(status.total) : null,
				share: status.total ? Math.min(1, status.downloaded / status.total) : null
			};
		case 'readyOnClose':
			if (newer) return { kind: 'readyOnClose', version: newer.version };
			break;
		case 'checking':
			if (!newer) return { kind: 'checking' };
			break;
	}
	if (!newer) return { kind: 'upToDate', checkedAt: status.checkedAt };
	return {
		kind: 'available',
		version: newer.version,
		notes: releaseNotes(newer.notes),
		date: newer.date,
		canInstall: !songOnStage,
		megabytes: status.total ? megabytes(status.total) : null
	};
}

/** The header's "Update ready" button: only when there is something new to act on. */
export function headerShowsUpdate(status: UpdateStatus | null): boolean {
	if (!status?.canUpdate || !status.newer) return false;
	return status.phase === 'idle' || status.phase === 'checking' || status.phase === 'preparing';
}

/** Whole megabytes, for "38 of 90 MB". */
export function megabytes(bytes: number): number {
	return Math.round(bytes / 1_000_000);
}

/** Lines that read like GitHub's "by @someone in https://…/pull/12" credit. */
const CREDIT = /\s+by\s+@\S+\s+in\s+\S+\s*$/;

/**
 * The bullet points of a release's notes, at most `limit`. GitHub's generated notes list each
 * merged pull request as "* Title by @user in https://…/pull/12"
 * (https://docs.github.com/en/repositories/releasing-projects-on-github/automatically-generated-release-notes);
 * the credit and links are left out so the card reads as a short list of what changed.
 */
export function releaseNotes(body: string | null, limit = 5): string[] {
	if (!body) return [];
	const items: string[] = [];
	for (const raw of body.split(/\r?\n/)) {
		const match = /^\s*[*-]\s+(.*)$/.exec(raw);
		if (!match) continue;
		const text = match[1].replace(CREDIT, '').trim();
		if (text && !/^https?:\/\//.test(text)) items.push(text);
		if (items.length === limit) break;
	}
	return items;
}
