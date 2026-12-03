/**
 * Versions every device compares, so a website deploy, a Songbird Box and a phone know when
 * they are out of step (docs/architecture.md, "Updates").
 */

/** The app's own version, bumped on every release. */
export const APP_VERSION = '0.0.1';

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

/** What /api/version answers, on the website and on a Box. */
export interface VersionInfo {
	mode: 'website' | 'box';
	app: string;
	protocol: number;
	/** Box only: the models installed on this device. */
	models?: ModelSet;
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
