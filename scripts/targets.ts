/**
 * The Rust target a desktop build is for, and Bun's matching target for `bun build --compile`.
 * Tauri wants each bundled program named with the Rust target it runs on
 * (https://v2.tauri.app/develop/sidecar/), for example songbird-room-x86_64-unknown-linux-gnu.
 *
 * The release workflow sets SONGBIRD_TARGET to cross-build (for example the Intel Mac build on an
 * Apple-silicon runner); without it the build is for this computer.
 */
import { $ } from 'bun';

/** Bun's compile targets (https://bun.com/docs/bundler/executables#cross-compile-to-other-platforms). */
const BUN_TARGETS: Record<string, string> = {
	'x86_64-unknown-linux-gnu': 'bun-linux-x64-baseline',
	'aarch64-unknown-linux-gnu': 'bun-linux-arm64',
	'x86_64-apple-darwin': 'bun-darwin-x64',
	'aarch64-apple-darwin': 'bun-darwin-arm64',
	'x86_64-pc-windows-msvc': 'bun-windows-x64-baseline',
	'aarch64-pc-windows-msvc': 'bun-windows-arm64'
};

export async function rustTarget(): Promise<string> {
	const set = process.env.SONGBIRD_TARGET?.trim();
	if (set) return set;
	return (await $`rustc --print host-tuple`.text()).trim();
}

/** Whether `target` is this computer's own, so cargo builds without `--target`. */
export async function isHost(target: string): Promise<boolean> {
	return (await $`rustc --print host-tuple`.text()).trim() === target;
}

export function bunTarget(rust: string): string {
	const bun = BUN_TARGETS[rust];
	if (!bun) throw new Error(`No Bun build for ${rust}; add it to scripts/targets.ts`);
	return bun;
}

export function exeSuffix(rust: string): string {
	return rust.includes('windows') ? '.exe' : '';
}
