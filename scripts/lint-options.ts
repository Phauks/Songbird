// Lint rules for `bun run lint` (`vp lint`, Oxlint inside Vite+; https://viteplus.dev/guide/lint),
// run in CI. They carry over the ESLint and typescript-eslint recommended sets that eslint.config.js
// used, as `vp migrate` translated them (https://viteplus.dev/guide/migrate).
// Oxlint checks the <script> part of a .svelte file but not its markup (https://oxc.rs/compatibility),
// and its JS plugins cannot load the Svelte parser yet (https://oxc.rs/docs/guide/usage/linter/js-plugins),
// so eslint-plugin-svelte's rules are gone. The Svelte compiler's own warnings still run in
// `bun run check` (svelte-check).
import type { UserConfig } from 'vite-plus';

export const LINT: UserConfig['lint'] = {
	plugins: ['typescript'],
	env: {
		builtin: true,
		browser: true,
		node: true
	},
	globals: {
		Bun: 'readonly'
	},
	ignorePatterns: [
		'build/',
		'.svelte-kit/',
		'src/lib/paraglide/',
		'node_modules/',
		'target/',
		'relay/node_modules/',
		'relay/.wrangler/'
	],
	rules: {
		'constructor-super': 'error',
		'for-direction': 'error',
		'getter-return': 'error',
		'no-async-promise-executor': 'error',
		'no-case-declarations': 'error',
		'no-class-assign': 'error',
		'no-compare-neg-zero': 'error',
		'no-cond-assign': 'error',
		'no-const-assign': 'error',
		'no-constant-binary-expression': 'error',
		'no-constant-condition': 'error',
		'no-control-regex': 'error',
		'no-debugger': 'error',
		'no-delete-var': 'error',
		'no-dupe-class-members': 'error',
		'no-dupe-else-if': 'error',
		'no-dupe-keys': 'error',
		'no-duplicate-case': 'error',
		'no-empty': 'error',
		'no-empty-character-class': 'error',
		'no-empty-pattern': 'error',
		'no-empty-static-block': 'error',
		'no-ex-assign': 'error',
		'no-extra-boolean-cast': 'error',
		'no-fallthrough': 'error',
		'no-func-assign': 'error',
		'no-global-assign': 'error',
		'no-import-assign': 'error',
		'no-invalid-regexp': 'error',
		'no-irregular-whitespace': 'error',
		'no-loss-of-precision': 'error',
		'no-misleading-character-class': 'error',
		'no-new-native-nonconstructor': 'error',
		'no-nonoctal-decimal-escape': 'error',
		'no-obj-calls': 'error',
		'no-prototype-builtins': 'error',
		'no-redeclare': 'error',
		'no-regex-spaces': 'error',
		'no-self-assign': 'error',
		'no-setter-return': 'error',
		'no-shadow-restricted-names': 'error',
		'no-sparse-arrays': 'error',
		'no-this-before-super': 'error',
		'no-unassigned-vars': 'error',
		// TypeScript already checks names, as typescript-eslint advises
		// (https://typescript-eslint.io/troubleshooting/faqs/eslint/#i-get-errors-from-the-no-undef-rule-about-global-variables-not-being-defined-even-though-there-are-no-typescript-errors).
		'no-undef': 'off',
		'no-unexpected-multiline': 'error',
		'no-unreachable': 'error',
		'no-unsafe-finally': 'error',
		'no-unsafe-negation': 'error',
		'no-unsafe-optional-chaining': 'error',
		'no-unused-labels': 'error',
		'no-unused-private-class-members': 'error',
		// A leading underscore marks a value left out on purpose, e.g. `const { plan: _plan, ...rest } = room`.
		'no-unused-vars': [
			'error',
			{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }
		],
		'no-useless-assignment': 'error',
		'no-useless-backreference': 'error',
		'no-useless-catch': 'error',
		'no-useless-escape': 'error',
		'no-with': 'error',
		'preserve-caught-error': 'error',
		'require-yield': 'error',
		'use-isnan': 'error',
		'valid-typeof': 'error',
		'no-array-constructor': 'error',
		// Everything that moves each frame shares one loop, so its reads and writes are batched and
		// extra work waits when frames run behind (src/lib/client/frame-loop.ts; Trevor, 2026-12-13).
		'no-restricted-globals': [
			'error',
			{ name: 'requestAnimationFrame', message: 'Use everyFrame or nextFrame from src/lib/client/frame-loop.ts.' },
			{ name: 'cancelAnimationFrame', message: 'Use the stop function everyFrame or nextFrame returns.' }
		],
		'no-unused-expressions': 'error',
		'typescript/ban-ts-comment': 'error',
		'typescript/no-duplicate-enum-values': 'error',
		'typescript/no-empty-object-type': 'error',
		'typescript/no-explicit-any': 'error',
		'typescript/no-extra-non-null-assertion': 'error',
		'typescript/no-misused-new': 'error',
		'typescript/no-namespace': 'error',
		'typescript/no-non-null-asserted-optional-chain': 'error',
		'typescript/no-require-imports': 'error',
		'typescript/no-this-alias': 'error',
		'typescript/no-unnecessary-type-constraint': 'error',
		'typescript/no-unsafe-declaration-merging': 'error',
		'typescript/no-unsafe-function-type': 'error',
		'typescript/no-wrapper-object-types': 'error',
		'typescript/prefer-as-const': 'error',
		'typescript/prefer-namespace-keyword': 'error',
		'typescript/triple-slash-reference': 'error'
	},
	overrides: [
		{
			files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
			rules: {
				'constructor-super': 'off',
				'getter-return': 'off',
				'no-class-assign': 'off',
				'no-const-assign': 'off',
				'no-dupe-class-members': 'off',
				'no-dupe-keys': 'off',
				'no-func-assign': 'off',
				'no-import-assign': 'off',
				'no-new-native-nonconstructor': 'off',
				'no-obj-calls': 'off',
				'no-redeclare': 'off',
				'no-setter-return': 'off',
				'no-this-before-super': 'off',
				'no-undef': 'off',
				'no-unreachable': 'off',
				'no-unsafe-negation': 'off',
				'no-var': 'error',
				'no-with': 'off',
				'prefer-const': 'error',
				'prefer-rest-params': 'error',
				'prefer-spread': 'error'
			}
		},
		{
			files: ['src/lib/client/frame-loop.ts', '**/*.test.ts', 'scripts/**'],
			rules: { 'no-restricted-globals': 'off' }
		},
		{
			files: ['*.svelte', '**/*.svelte'],
			rules: {
				'no-inner-declarations': 'off',
				'no-self-assign': 'off'
			}
		}
	]
};
