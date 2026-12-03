/**
 * Writes src-tauri/tauri.updater.conf.json for a release build (scripts/release.ts, updaterConfig).
 * The release workflow runs it with TAURI_UPDATER_PUBKEY from the repository's variables; the
 * private key never comes near this file (docs/releasing.md).
 */
import { writeFileSync } from 'node:fs';
import { updaterConfig } from './release.ts';

const repository = process.env.GITHUB_REPOSITORY ?? 'Phauks/Songbird';
const config = updaterConfig(process.env.TAURI_UPDATER_PUBKEY, repository);
writeFileSync('src-tauri/tauri.updater.conf.json', JSON.stringify(config, null, '\t') + '\n');
console.log(
	Object.keys(config).length
		? `Updater on: signed update files, feed on ${repository}'s latest release`
		: 'Updater off: no TAURI_UPDATER_PUBKEY, so this build cannot update itself'
);
