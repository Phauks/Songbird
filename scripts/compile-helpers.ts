/**
 * Builds Songbird's own Rust helpers (songbird-processor and songbird-lyrics) for a release and
 * puts them where Tauri bundles them, named for the Rust target (scripts/targets.ts). The app
 * installs them next to its own program, where the room server looks first (box/prep-setup.ts),
 * so they update with the app.
 *
 * Only release builds bundle them (src-tauri/tauri.release.conf.json); `bun run tauri dev` and CI
 * use the copies in target/release.
 */
import { $ } from 'bun';
import { copyFileSync, mkdirSync } from 'node:fs';
import { exeSuffix, isHost, rustTarget } from './targets.ts';

const HELPERS = ['songbird-processor', 'songbird-lyrics'];

const target = await rustTarget();
const host = await isHost(target);
const packages = HELPERS.flatMap((name) => ['-p', name]);
if (host) await $`cargo build --release --locked ${packages}`;
else await $`cargo build --release --locked --target ${target} ${packages}`;

const built = host ? 'target/release' : `target/${target}/release`;
mkdirSync('src-tauri/binaries', { recursive: true });
for (const name of HELPERS) {
	const exe = exeSuffix(target);
	const to = `src-tauri/binaries/${name}-${target}${exe}`;
	copyFileSync(`${built}/${name}${exe}`, to);
	console.log(`Copied ${to}`);
}
