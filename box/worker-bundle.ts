/**
 * Finds the worker bundle CI published (worker/profile.json `bundle`,
 * .github/workflows/worker-bundle.yml): Songbird's programs and pinned tools as one gzipped tar,
 * stored as an OCI artifact in the GitHub container registry. The room server reads the tag's
 * manifest when it rents and hands the machine the archive's digest, so the machine fetches and
 * checks exactly that archive even if `main` moves on while it starts.
 *
 * The registry calls follow the OCI distribution spec (pull a manifest, pull a blob:
 * https://github.com/opencontainers/distribution-spec/blob/main/spec.md). ghcr.io hands out
 * anonymous pull tokens for public packages at `/token`.
 */
import type { BundleRef } from '../src/lib/core/prep/worker-profile.ts';

/** The archive layer's media type, set by the workflow when it pushes. */
export const BUNDLE_LAYER_TYPE = 'application/vnd.songbird.worker.layer.v1.tar+gzip';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** An anonymous pull token for one repository. */
export async function registryToken(ref: Pick<BundleRef, 'registry' | 'repository'>, fetchImpl: Fetch = fetch): Promise<string> {
	const url = `https://${ref.registry}/token?scope=repository:${ref.repository}:pull`;
	const response = await fetchImpl(url, { signal: AbortSignal.timeout(20_000) });
	if (!response.ok) throw new Error(`${ref.registry} gave no pull token (${response.status})`);
	const token = ((await response.json()) as { token?: unknown }).token;
	if (typeof token !== 'string' || !token) throw new Error(`${ref.registry} gave no pull token`);
	return token;
}

/** The digest (`sha256:<hex>`) of the archive the tag points at now. */
export async function resolveBundle(ref: BundleRef, fetchImpl: Fetch = fetch): Promise<string> {
	const token = await registryToken(ref, fetchImpl);
	const response = await fetchImpl(`https://${ref.registry}/v2/${ref.repository}/manifests/${ref.tag}`, {
		headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.oci.image.manifest.v1+json' },
		signal: AbortSignal.timeout(20_000)
	});
	if (!response.ok) throw new Error(`No worker bundle at ${ref.registry}/${ref.repository}:${ref.tag} (${response.status})`);
	const manifest = (await response.json()) as { layers?: { mediaType?: unknown; digest?: unknown }[] };
	const digest = manifest.layers?.find((layer) => layer.mediaType === BUNDLE_LAYER_TYPE)?.digest;
	if (typeof digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(digest)) throw new Error('The worker bundle has no archive layer');
	return digest;
}
