// The build the page is running, stamped in by vite.config.ts (`__SONGBIRD_BUILD__`), for
// Settings > About.
import { APP_VERSION } from '#lib/core/updates/version.ts';
import type { BuildInfo } from '#lib/core/updates/build.ts';

export const BUILD: BuildInfo = typeof __SONGBIRD_BUILD__ === 'undefined' ? { version: APP_VERSION, builtAt: '', commit: '' } : __SONGBIRD_BUILD__;
