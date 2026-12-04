/** Finding the worker bundle on GitHub Releases, against a stand-in. Run with `bun test box`. */
import { describe, expect, test } from 'bun:test';
import { resolveBundle } from './worker-bundle.ts';

const hex = 'c'.repeat(64);
const release = 'https://github.com/Phauks/Songbird/releases/download/v0.2.0/songbird-worker-linux-x64.tgz';
const dev = 'https://github.com/Phauks/Songbird/releases/download/worker-dev/songbird-worker-linux-x64.tgz';

function site(files: Record<string, string>) {
	const asked: string[] = [];
	const fake = async (url: string) => {
		asked.push(url);
		return url in files ? new Response(files[url]) : new Response('Not Found', { status: 404 });
	};
	return { fake, asked };
}

describe('worker bundle', () => {
	test("takes this version's release first, reading the hash from its .sha256 file", async () => {
		const { fake, asked } = site({ [`${release}.sha256`]: `${hex.toUpperCase()}  songbird-worker-linux-x64.tgz\n`, [`${dev}.sha256`]: 'd'.repeat(64) });
		expect(await resolveBundle([release, dev], fake)).toEqual({ url: release, sha256: hex });
		expect(asked).toEqual([`${release}.sha256`]);
	});

	test('falls back to the development prerelease when this version has no release', async () => {
		const { fake } = site({ [`${dev}.sha256`]: hex });
		expect(await resolveBundle([release, dev], fake)).toEqual({ url: dev, sha256: hex });
	});

	test('fails plainly when nothing is published or the hash is not one', async () => {
		await expect(resolveBundle([release], site({}).fake)).rejects.toThrow('No worker bundle');
		await expect(resolveBundle([release], site({ [`${release}.sha256`]: "x'; rm" }).fake)).rejects.toThrow('not a SHA-256');
		await expect(resolveBundle([], site({}).fake)).rejects.toThrow('No address');
	});
});
