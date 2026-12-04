/**
 * One set of Paraglide compiler options for the Vite plugin (vite.config.ts) and for
 * `bun run messages` (scripts/compile-messages.ts), which the type check runs first so
 * svelte-check sees the generated m.name() functions.
 *
 * Strategy (https://paraglidejs.com/strategy): the device's own language list, else English. The
 * language picked on this device is kept by src/lib/client/language.svelte.ts, which checks it first.
 * Each screen is its own browser page, so a guest's phone and the TV can show different languages (docs/languages.md).
 */
export const PARAGLIDE = {
	project: './project.inlang',
	outdir: './src/lib/paraglide',
	emitTsDeclarations: true,
	strategy: ['preferredLanguage', 'baseLocale']
} as const satisfies {
	project: string;
	outdir: string;
	emitTsDeclarations: boolean;
	strategy: string[];
};
