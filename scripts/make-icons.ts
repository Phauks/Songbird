/**
 * Rebuilds every logo file from `src/lib/brand/mark.ts`: the app icon source, the favicon,
 * and the desktop app's icon set. Run `bun run icons` after changing the logo.
 *
 * `tauri icon` makes all the sizes from one square SVG or PNG
 * (https://v2.tauri.app/develop/icons/). Songbird ships only as a desktop app, so the
 * Android and iOS sets it also makes are removed.
 */
import { $ } from 'bun';
import { rm } from 'node:fs/promises';
import { appIconSvg, markSvg } from '../src/lib/brand/mark.ts';

export const APP_ICON_SOURCE = 'src-tauri/icons/app-icon.svg';
export const FAVICON = 'static/favicon.svg';

await Bun.write(APP_ICON_SOURCE, appIconSvg());
await Bun.write(FAVICON, markSvg());
await $`bunx tauri icon ${APP_ICON_SOURCE}`;
await rm('src-tauri/icons/android', { recursive: true, force: true });
await rm('src-tauri/icons/ios', { recursive: true, force: true });
console.log(`Wrote ${APP_ICON_SOURCE}, ${FAVICON} and the icon set in src-tauri/icons`);
