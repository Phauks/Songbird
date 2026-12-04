/**
 * Rules for desktop releases, kept free of file and process calls so they can be tested
 * (docs/releasing.md).
 */

/** Where a released app looks for newer versions: the static file tauri-action keeps on the
 * newest published GitHub Release (https://v2.tauri.app/plugin/updater/, "Static JSON File").
 * GitHub's /releases/latest/ skips drafts and pre-releases, so a half-built release is never offered. */
export function updateFeed(repository: string): string {
	return `https://github.com/${repository}/releases/latest/download/latest.json`;
}

/**
 * The extra Tauri config a release build merges in. With the updater's public key it turns on
 * signed update files and the updater plugin; without one (a pull-request test build, or before
 * the key is set up) it adds nothing, and the app builds without the updater.
 */
export function updaterConfig(publicKey: string | undefined, repository: string): object {
	const pubkey = publicKey?.trim();
	if (!pubkey) return {};
	return {
		bundle: { createUpdaterArtifacts: true },
		plugins: {
			updater: {
				pubkey,
				endpoints: [updateFeed(repository)],
				// A small progress window, no questions; the default (https://v2.tauri.app/plugin/updater/).
				windows: { installMode: 'passive' }
			}
		}
	};
}

const VERSION = /^\d+\.\d+\.\d+$/;

/** A plain release version such as 0.2.0 (Tauri's updater compares versions as semver). */
export function isVersion(text: string): boolean {
	return VERSION.test(text);
}

/** The version a tag such as v0.2.0 releases, or null when it is not a release tag. */
export function tagVersion(tag: string): string | null {
	const version = tag.replace(/^refs\/tags\//, '').replace(/^v/, '');
	return isVersion(version) ? version : null;
}

/** Sets the version in package.json or tauri.conf.json text, keeping the rest as it was. */
export function setJsonVersion(text: string, version: string): string {
	const out = text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`);
	if (out === text && !text.includes(`"version": "${version}"`)) throw new Error('No "version" field found');
	return out;
}

/** Sets the [package] version in a Cargo.toml. */
export function setCargoVersion(text: string, version: string): string {
	const out = text.replace(/(\[package\][^[]*?\nversion\s*=\s*")[^"]*(")/, `$1${version}$2`);
	if (out === text && !text.includes(`version = "${version}"`)) throw new Error('No [package] version found');
	return out;
}

/** Sets APP_VERSION in src/lib/core/updates/version.ts. */
export function setAppVersion(text: string, version: string): string {
	const out = text.replace(/(export const APP_VERSION = ')[^']*(')/, `$1${version}$2`);
	if (out === text && !text.includes(`APP_VERSION = '${version}'`)) throw new Error('No APP_VERSION found');
	return out;
}
