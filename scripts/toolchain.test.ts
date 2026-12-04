// Vite+ bundles its own Vite and Vitest, and package.json must point `vite` and `vitest` at those
// same versions, or two copies of Vitest's internals load at once (https://viteplus.dev/guide/migrate).
// Dependabot can update the three packages one at a time (https://github.com/voidzero-dev/vite-plus/issues/2356),
// so this test fails a pull request that leaves them out of step. To fix it, update the three
// together; `bunx vp toolchain` lists the versions the installed Vite+ needs.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const app = JSON.parse(readFileSync('package.json', 'utf8'));
const vitePlus = JSON.parse(readFileSync('node_modules/vite-plus/package.json', 'utf8'));

describe('Vite+ toolchain pins', () => {
	it('points vite at the Vite+ core that vite-plus uses', () => {
		expect(app.devDependencies.vite).toBe(vitePlus.dependencies.vite);
		expect(app.overrides.vite).toBe(vitePlus.dependencies.vite);
	});

	it('pins vitest to the Vitest that vite-plus bundles', () => {
		expect(app.devDependencies.vitest).toBe(vitePlus.dependencies.vitest);
		expect(app.overrides.vitest).toBe(vitePlus.dependencies.vitest);
	});
});
