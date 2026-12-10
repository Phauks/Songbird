/**
 * A request's body as text when it is at most `max` bytes, else null. The bytes are counted as
 * they arrive, so a body larger than it says (or one that gives no length) is never read into
 * memory whole.
 */
export async function textUpTo(request: Request, max: number): Promise<string | null> {
	if (Number(request.headers.get('content-length') ?? 0) > max) return null;
	if (!request.body) return '';
	const reader = request.body.getReader();
	const parts: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > max) {
			await reader.cancel();
			return null;
		}
		parts.push(value);
	}
	const bytes = new Uint8Array(size);
	let at = 0;
	for (const part of parts) {
		bytes.set(part, at);
		at += part.length;
	}
	return new TextDecoder().decode(bytes);
}
