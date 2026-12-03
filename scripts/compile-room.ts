/**
 * Compiles the room server (box/server.ts) into one executable for the desktop app to bundle.
 * Tauri wants each bundled program named with the Rust target it runs on
 * (https://v2.tauri.app/develop/sidecar/), for example songbird-room-x86_64-unknown-linux-gnu.
 */
import { $ } from 'bun';

const target = (await $`rustc --print host-tuple`.text()).trim();
const extension = process.platform === 'win32' ? '.exe' : '';
const outfile = `src-tauri/binaries/songbird-room-${target}${extension}`;
await $`bun build box/server.ts --compile --outfile ${outfile}`;
console.log(`Built ${outfile}`);
