/**
 * Rules for releases, kept free of file and process calls so they can be tested
 * (docs/releasing.md). A release carries the rented GPU worker bundle for its version.
 */

const VERSION = /^\d+\.\d+\.\d+$/;

/** A plain release version such as 0.2.0. */
export function isVersion(text: string): boolean {
	return VERSION.test(text);
}

/** The version a tag such as v0.2.0 releases, or null when it is not a release tag. */
export function tagVersion(tag: string): string | null {
	const version = tag.replace(/^refs\/tags\//, '').replace(/^v/, '');
	return isVersion(version) ? version : null;
}

/** Sets the version in package.json text, keeping the rest as it was. */
export function setJsonVersion(text: string, version: string): string {
	const out = text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`);
	if (out === text && !text.includes(`"version": "${version}"`)) throw new Error('No "version" field found');
	return out;
}

/** Sets APP_VERSION in src/lib/core/updates/version.ts. */
export function setAppVersion(text: string, version: string): string {
	const out = text.replace(/(export const APP_VERSION = ')[^']*(')/, `$1${version}$2`);
	if (out === text && !text.includes(`APP_VERSION = '${version}'`)) throw new Error('No APP_VERSION found');
	return out;
}
