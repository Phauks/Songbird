/**
 * Rebuilds every logo file from `src/lib/brand/mark.ts`: the app icon source, the favicon,
 * the desktop app's icon set, and the phone icons and manifest for guests who keep Songbird on
 * their home screen. Run `bun run icons` after changing the logo.
 *
 * `tauri icon` makes all the sizes from one square SVG or PNG
 * (https://v2.tauri.app/develop/icons/). Songbird ships only as a desktop app, so the
 * Android and iOS sets it also makes are removed. Phone icons use its `--png` option, which
 * writes only the given sizes as `<size>x<size>.png`.
 */
import { $ } from 'bun';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appIconSvg, markSvg, PHONE_ICONS, webManifest } from '../src/lib/brand/mark.ts';

export const APP_ICON_SOURCE = 'src-tauri/icons/app-icon.svg';
export const FAVICON = 'static/favicon.svg';
export const PHONE_ICON_DIR = 'static/icons';
export const MANIFEST = 'static/manifest.webmanifest';

await Bun.write(APP_ICON_SOURCE, appIconSvg());
await Bun.write(FAVICON, markSvg());
await $`bunx tauri icon ${APP_ICON_SOURCE}`;
await rm('src-tauri/icons/android', { recursive: true, force: true });
await rm('src-tauri/icons/ios', { recursive: true, force: true });

for (const [file, icon] of Object.entries(PHONE_ICONS)) {
	const work = await mkdtemp(join(tmpdir(), 'songbird-icon-'));
	const source = join(work, 'source.svg');
	await Bun.write(source, icon.svg());
	await $`bunx tauri icon ${source} --output ${work} --png ${icon.size}`.quiet();
	await Bun.write(join(PHONE_ICON_DIR, file), Bun.file(join(work, `${icon.size}x${icon.size}.png`)));
	await rm(work, { recursive: true, force: true });
}
await Bun.write(MANIFEST, webManifest());
console.log(`Wrote ${APP_ICON_SOURCE}, ${FAVICON}, the icon set in src-tauri/icons, ${PHONE_ICON_DIR} and ${MANIFEST}`);
