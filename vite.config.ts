// Build, tests and lint for the app, run through Vite+ (`vp build`, `vp test`, `vp lint`;
// https://viteplus.dev/guide/). Vite+ is Vite with Vitest and Oxlint under one command.
import { defineConfig, lazyPlugins } from 'vite-plus';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { PARAGLIDE } from './scripts/paraglide-options.ts';
import { LINT } from './scripts/lint-options.ts';
import { execSync } from 'node:child_process';
import { APP_VERSION } from './src/lib/core/updates/version.ts';
import { BUILD_INFO_PATH, type BuildInfo } from './src/lib/core/updates/build.ts';

/** The commit this checkout is on, or empty outside a git checkout. */
function gitCommit(): string {
	try {
		return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
	} catch {
		return '';
	}
}

// Stamped into the pages for Settings > About (src/lib/client/build-info.ts), and saved among the
// built pages for the relay's room-code page (relay/src/build-info.ts).
const BUILD: BuildInfo = { version: APP_VERSION, builtAt: new Date().toISOString(), commit: gitCommit() };

export default defineConfig({
	define: { __SONGBIRD_BUILD__: JSON.stringify(BUILD) },
	// lazyPlugins keeps `vp lint` from loading SvelteKit and Paraglide, which only builds and tests need
	// (https://viteplus.dev/guide/migrate).
	plugins: lazyPlugins(() => [
		{
			name: 'songbird-build-info',
			apply: 'build',
			generateBundle() {
				this.emitFile({ type: 'asset', fileName: BUILD_INFO_PATH.slice(1), source: JSON.stringify(BUILD) });
			}
		},
		// Screen text lives in messages/{locale}.json and compiles to typed m.name() functions
		// in src/lib/paraglide (docs/languages.md).
		paraglideVitePlugin(PARAGLIDE),
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// A single-page app served by the relay (relay/src/index.ts); unknown paths fall back to it.
			adapter: adapter({ fallback: 'index.html' }),
			// src/service-worker runs only on pages that came through the Songbird relay, so the phone page
			// registers it itself after asking the room (src/lib/client/install.svelte.ts).
			serviceWorker: { register: false },
			// Open pages look for a new build every minute, not every hour, and reload by themselves
			// between songs (src/lib/client/new-builds.svelte.ts).
			version: { pollInterval: 60_000 }
		})
	]),
	server: {
		// `bunx wrangler dev --port 8787` in relay/ runs the relay and its rooms; the dev server forwards to it.
		proxy: { '/api': { target: 'http://localhost:8787', ws: true } }
	},
	test: {
		projects: [
			{ extends: true, test: { name: 'rules', include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'], exclude: ['src/**/*.svelte.test.ts'] } },
			// Tests of `.svelte.ts` files whose `$effect`s must run: Svelte's browser build, not the server's
			// (https://svelte.dev/docs/svelte/testing; scripts/browser-environment.ts).
			{
				extends: true,
				resolve: { conditions: ['browser'] },
				test: {
					name: 'effects',
					include: ['src/**/*.svelte.test.ts'],
					environment: './scripts/browser-environment.ts',
					server: { deps: { inline: ['svelte'] } }
				}
			}
		]
	},
	lint: LINT
});
