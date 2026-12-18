/**
 * One way to ask Deezer's open API (https://developers.deezer.com/api). Deezer answers some
 * errors, a quota one among them, with status 200 and a body of `{"error": {...}}`
 * (https://developers.deezer.com/api/errors), so the body is checked too: an error must never be
 * kept as an empty page (second app review, finding 42).
 */
export const DEEZER_API = 'https://api.deezer.com';

export class DeezerError extends Error {}

/** The JSON Deezer answers for `path` (starting with `/`); throws on any error, however it arrives. */
export async function deezerGet(path: string): Promise<unknown> {
	const response = await fetch(DEEZER_API + path, { signal: AbortSignal.timeout(6000) });
	if (!response.ok) throw new DeezerError(`Deezer answered ${response.status}`);
	return deezerData(await response.json());
}

/** The body itself, or a throw when it is Deezer's error object. */
export function deezerData(data: unknown): unknown {
	if (data && typeof data === 'object' && 'error' in data) {
		const error = (data as { error?: { message?: unknown } }).error;
		throw new DeezerError(`Deezer: ${typeof error?.message === 'string' ? error.message : 'error'}`);
	}
	return data;
}
