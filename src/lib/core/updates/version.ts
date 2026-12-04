/**
 * Versions every device compares, so the desktop app, a Songbird Box and a phone know when
 * they are out of step (docs/architecture.md, "Updates").
 */

/** The app's own version, bumped on every release. */
export const APP_VERSION = '0.1.0';

/**
 * The room protocol version. A change that old screens cannot read raises it; a screen whose
 * version differs from its room's shows "Update available" and reloads to the new build.
 */
export const PROTOCOL_VERSION = 1;

/**
 * The processing models a song package was made with. Each package records these, so after a
 * model update the Box can list the songs worth re-processing instead of redoing everything.
 */
export interface ModelSet {
	separation: string;
	pitch: string;
	alignment: string;
}

/** What /api/version answers. */
export interface VersionInfo {
	/**
	 * "desktop" inside the Tauri app, "box" when the room server runs on its own, "web" when the
	 * room runs in the relay and every screen is a web page (docs/architecture.md).
	 */
	mode: 'desktop' | 'box' | 'web';
	app: string;
	protocol: number;
	/** Box only: the models installed on this device. */
	models?: ModelSet;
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

/** Songs whose package was made with an older model than the one installed now. */
export function staleSongs<T extends { models: ModelSet }>(packages: readonly T[], installed: ModelSet): T[] {
	return packages.filter(
		(item) =>
			item.models.separation !== installed.separation ||
			item.models.pitch !== installed.pitch ||
			item.models.alignment !== installed.alignment
	);
}
