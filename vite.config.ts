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
			// A single-page app served by the room server (box/server.ts); unknown paths fall back to it.
			adapter: adapter({ fallback: 'index.html' })
		})
	],
	server: {
		// `bun run dev:box` runs the room server on 8080; the dev server forwards to it.
		proxy: { '/api': { target: 'http://localhost:8080', ws: true } }
	},
	test: { include: ['src/**/*.test.ts'] }
});
