/** Finding the worker bundle in the registry, against a stand-in for ghcr.io. Run with `bun test box`. */
import { describe, expect, test } from 'bun:test';
import { BUNDLE_LAYER_TYPE, resolveBundle } from './worker-bundle.ts';

const ref = { registry: 'ghcr.io', repository: 'phauks/songbird-worker', tag: 'main' };
const digest = `sha256:${'c'.repeat(64)}`;

function registry(manifest: unknown, tokenStatus = 200) {
	const calls: { url: string; auth: string | null; accept: string | null }[] = [];
	const fake = async (url: string, init?: RequestInit) => {
		const headers = new Headers(init?.headers);
		calls.push({ url, auth: headers.get('authorization'), accept: headers.get('accept') });
		if (url.includes('/token?')) return tokenStatus === 200 ? Response.json({ token: 'anon' }) : new Response('no', { status: tokenStatus });
		if (url.endsWith('/manifests/main')) return Response.json(manifest);
		return new Response('nope', { status: 404 });
	};
	return { fake, calls };
}

describe('worker bundle', () => {
	test('reads the archive digest the tag points at, with an anonymous token', async () => {
		const { fake, calls } = registry({ layers: [{ mediaType: 'application/vnd.oci.empty.v1+json', digest: 'sha256:00' }, { mediaType: BUNDLE_LAYER_TYPE, digest }] });
		expect(await resolveBundle(ref, fake)).toBe(digest);
		expect(calls[0].url).toBe('https://ghcr.io/token?scope=repository:phauks/songbird-worker:pull');
		expect(calls[1]).toMatchObject({ url: 'https://ghcr.io/v2/phauks/songbird-worker/manifests/main', auth: 'Bearer anon' });
		expect(calls[1].accept).toContain('application/vnd.oci.image.manifest.v1+json');
	});

	test('fails plainly with no token, no archive layer or a strange digest', async () => {
		await expect(resolveBundle(ref, registry({}, 403).fake)).rejects.toThrow('no pull token');
		await expect(resolveBundle(ref, registry({ layers: [] }).fake)).rejects.toThrow('no archive layer');
		await expect(resolveBundle(ref, registry({ layers: [{ mediaType: BUNDLE_LAYER_TYPE, digest: "sha256:'; rm" }] }).fake)).rejects.toThrow(
			'no archive layer'
		);
		await expect(resolveBundle({ ...ref, tag: 'gone' }, registry({}).fake)).rejects.toThrow('No worker bundle');
	});
});
