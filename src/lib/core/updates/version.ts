/**
 * Versions every screen compares with its room, so a page from an older build knows to reload
 * (docs/architecture.md, "Updates").
 */

/** The app's own version, bumped on every release. */
export const APP_VERSION = '0.1.0';

/**
 * The room protocol version. A change that old screens cannot read raises it; a screen whose
 * version differs from its room's shows "Update available" and reloads to the new build.
 */
export const PROTOCOL_VERSION = 1;

/** What /api/version answers. */
export interface VersionInfo {
	/** The room runs in the relay and every screen is a web page (docs/architecture.md). */
	mode: 'web';
	app: string;
	protocol: number;
	/**
	 * Whether this page came through the Songbird relay, where phones may keep Songbird on their
	 * home screen (`onRelay` in install.ts). Worked out per request.
	 */
	install?: boolean;
}

/** True when a screen and its server can no longer talk and the screen must reload. */
export function needsReload(screenProtocol: number, serverProtocol: number): boolean {
	return screenProtocol !== serverProtocol;
}
