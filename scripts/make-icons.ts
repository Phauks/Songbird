/**
 * Rebuilds every logo file from `src/lib/brand/mark.ts`: the favicon, and the icons and manifest
 * for the installed app. Run `bun run icons` after changing the logo.
 *
 * The PNG icons are drawn from SVG by the Tauri command line's `icon` command, fetched by bunx
 * only when this runs (https://v2.tauri.app/reference/cli/#icon). Its `--png` option writes only
 * the given size, as `<size>x<size>.png`.
 */
import { $ } from 'bun';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { markSvg, PHONE_ICONS, webManifest } from '../src/lib/brand/mark.ts';

export const FAVICON = 'static/favicon.svg';
export const PHONE_ICON_DIR = 'static/icons';
export const MANIFEST = 'static/manifest.webmanifest';

await Bun.write(FAVICON, markSvg());
for (const [file, icon] of Object.entries(PHONE_ICONS)) {
	const work = await mkdtemp(join(tmpdir(), 'songbird-icon-'));
	const source = join(work, 'source.svg');
	await Bun.write(source, icon.svg());
	await $`bunx --package @tauri-apps/cli@2 tauri icon ${source} --output ${work} --png ${icon.size}`.quiet();
	await Bun.write(join(PHONE_ICON_DIR, file), Bun.file(join(work, `${icon.size}x${icon.size}.png`)));
	await rm(work, { recursive: true, force: true });
}
await Bun.write(MANIFEST, webManifest());
console.log(`Wrote ${FAVICON}, ${PHONE_ICON_DIR} and ${MANIFEST}`);
