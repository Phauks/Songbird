// Lint for the TypeScript and Svelte code: `bun run lint`, run in CI.
// Base: the recommended sets of ESLint, typescript-eslint and eslint-plugin-svelte
// (https://typescript-eslint.io/getting-started, https://sveltejs.github.io/eslint-plugin-svelte/user-guide/).
import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';

export default ts.config(
	js.configs.recommended,
	...ts.configs.recommended,
	...svelte.configs.recommended,
	{
		languageOptions: { globals: { ...globals.browser, ...globals.node, Bun: 'readonly' } }
	},
	{
		files: ['**/*.svelte', '**/*.svelte.ts'],
		languageOptions: { parserOptions: { parser: ts.parser } }
	},
	{
		rules: {
			// TypeScript already checks names; typescript-eslint advises turning this off
			// (https://typescript-eslint.io/troubleshooting/faqs/eslint/#i-get-errors-from-the-no-undef-rule-about-global-variables-not-being-defined-even-though-there-are-no-typescript-errors).
			'no-undef': 'off',
			// A leading underscore marks a value left out on purpose, e.g. `const { plan: _plan, ...rest } = room`.
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }
			],
			// Our own choices: plain Map and Set are used for caches that must not trigger updates;
			// the pages are one static app at the server's root, so links need no resolve();
			// `{' '}` keeps spaces between inline elements; lists that never reorder need no keys.
			'svelte/prefer-svelte-reactivity': 'off',
			'svelte/no-navigation-without-resolve': 'off',
			'svelte/no-useless-mustaches': 'off',
			'svelte/require-each-key': 'off'
		}
	},
	{
		ignores: ['build/', '.svelte-kit/', 'src/lib/paraglide/', 'node_modules/', 'target/', 'src-tauri/', 'relay/node_modules/', 'relay/.wrangler/']
	}
);
