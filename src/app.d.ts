// See https://svelte.dev/docs/kit/types#app.d.ts
import type { BuildInfo } from '#lib/core/updates/build.ts';

declare global {
	namespace App {}
	/** Stamped in at build time by vite.config.ts; read it through src/lib/client/build-info.ts. */
	const __SONGBIRD_BUILD__: BuildInfo;
}

export {};
