/**
 * Finds the worker bundle (worker/profile.json `bundle`): Songbird's programs and pinned tools as
 * one gzipped tar, attached to each GitHub Release with a `.sha256` file by the Release workflow
 * (.github/workflows/worker-bundle.yml). The room server reads the SHA-256 when it rents and hands
 * it to the machine, which checks the archive before unpacking it.
 */

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The first address whose `.sha256` file answers, with that hash. Throws when none does. */
export async function resolveBundle(urls: readonly string[], fetchImpl: Fetch = (url, init) => fetch(url, init)): Promise<{ url: string; sha256: string }> {
	let last = 'No address for the worker bundle';
	for (const url of urls) {
		try {
			const response = await fetchImpl(`${url}.sha256`, { signal: AbortSignal.timeout(20_000) });
			if (!response.ok) {
				last = `No worker bundle at ${url} (${response.status})`;
				continue;
			}
			const hash = (await response.text()).trim().split(/\s+/)[0]?.toLowerCase() ?? '';
			if (/^[0-9a-f]{64}$/.test(hash)) return { url, sha256: hash };
			last = `The worker bundle's .sha256 at ${url} is not a SHA-256`;
		} catch (error) {
			last = `Could not reach ${url}: ${error instanceof Error ? error.message : String(error)}`;
		}
	}
	throw new Error(last);
}
