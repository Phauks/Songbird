/**
 * Compiles the room server (box/server.ts) into one executable for the desktop app to bundle,
 * named for the Rust target it runs on (scripts/targets.ts).
 */
import { $ } from 'bun';
import { bunTarget, exeSuffix, isHost, rustTarget } from './targets.ts';

const target = await rustTarget();
const outfile = `src-tauri/binaries/songbird-room-${target}${exeSuffix(target)}`;
if (await isHost(target)) await $`bun build box/server.ts --compile --outfile ${outfile}`;
else await $`bun build box/server.ts --compile --target=${bunTarget(target)} --outfile ${outfile}`;
console.log(`Built ${outfile}`);
