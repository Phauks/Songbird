import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// A single-page app served as Workers static assets; unknown paths fall back to it.
			adapter: adapter({ fallback: 'index.html' })
		})
	],
	server: {
		// `bun run dev:worker` runs the Worker (rooms) on 8787; the dev server forwards to it.
		proxy: { '/api': { target: 'http://localhost:8787', ws: true } }
	},
	test: { include: ['src/**/*.test.ts'] }
});
