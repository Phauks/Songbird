/**
 * Sets the app's version everywhere it is written, before tagging a release:
 * `bun run release:version 0.2.0`, then commit, merge, and push the tag v0.2.0 (docs/releasing.md).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { isVersion, setAppVersion, setJsonVersion } from './release.ts';

const version = process.argv[2] ?? '';
if (!isVersion(version)) {
	console.error('Give a version like 0.2.0');
	process.exit(1);
}

const edits: [string, (text: string, version: string) => string][] = [
	['package.json', setJsonVersion],
	['src/lib/core/updates/version.ts', setAppVersion]
];
for (const [path, edit] of edits) writeFileSync(path, edit(readFileSync(path, 'utf8'), version));
console.log(`Version set to ${version}. Commit it, merge it, then tag v${version}.`);
