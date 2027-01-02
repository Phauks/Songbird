/**
 * A Vitest environment that compiles Svelte for the browser, so a test can run `$effect`s (Vitest
 * builds for the server otherwise, where effects never run). It adds no DOM; a test stubs what it
 * needs. vite.config.ts uses it for `*.svelte.test.ts` files
 * (https://vitest.dev/guide/environment#custom-environment).
 */
export default {
	name: 'songbird-browser',
	viteEnvironment: 'client',
	setup() {
		return { teardown() {} };
	}
};
