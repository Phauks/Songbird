/**
 * The rented GPU from the admin screen (box/rented-gpu.ts). Every route is host only, because it
 * spends the host's money.
 *
 *   GET    /api/gpu            status: settings, phase, machine, tonight's spending, problems
 *   POST   /api/gpu/settings   change settings (src/lib/core/prep/rented-gpu.ts parseRentedGpuSettings)
 *   POST   /api/gpu/key        {key}: sign in. The provider is asked whose account the key opens,
 *                              and only a key it takes is kept, in the system keychain. Answers
 *                              the status, or {reason} (SignInResult) with 400, 502 or 500
 *   DELETE /api/gpu/key        sign out: stop any machine and forget the key; with ?delete=1 also
 *                              delete the key at the provider. Answers the status and {deleted}
 *   GET    /api/gpu/offers     a few machines for rent now within the limits, cheapest first
 *   POST   /api/gpu/start      rent a machine now instead of at the first song
 *   POST   /api/gpu/stop       delete the machine now
 *
 * The key is never sent back, only whether one is kept.
 */
import { hostOnly, type Handler } from './config.ts';
import type { RentedGpu } from './rented-gpu.ts';

export function gpuApi(gpu: RentedGpu, isHost: (request: Request) => boolean): Handler {
	return async (request, url) => {
		if (url.pathname !== '/api/gpu' && !url.pathname.startsWith('/api/gpu/')) return null;
		if (!isHost(request)) return hostOnly();
		const route = `${request.method} ${url.pathname}`;
		switch (route) {
			case 'GET /api/gpu':
				return Response.json(gpu.status());
			case 'POST /api/gpu/settings': {
				const status = await gpu.update(await request.json().catch(() => null));
				return status ? Response.json(status) : new Response('Bad settings', { status: 400 });
			}
			case 'POST /api/gpu/key': {
				const { key } = (await request.json().catch(() => ({}))) as { key?: unknown };
				const result = typeof key === 'string' ? await gpu.signIn(key) : 'format';
				if (result === 'ok') return Response.json(gpu.status());
				const status = result === 'unreachable' ? 502 : result === 'keychain' ? 500 : 400;
				return Response.json({ ...gpu.status(), reason: result }, { status });
			}
			case 'DELETE /api/gpu/key': {
				const { deleted } = await gpu.signOut(url.searchParams.get('delete') === '1');
				return Response.json({ ...gpu.status(), deleted });
			}
			case 'GET /api/gpu/offers':
				try {
					return Response.json({ offers: await gpu.preview() });
				} catch (error) {
					return Response.json({ offers: [], error: String(error instanceof Error ? error.message : error) }, { status: 502 });
				}
			case 'POST /api/gpu/start':
				await gpu.startNow();
				return Response.json(gpu.status());
			case 'POST /api/gpu/stop':
				await gpu.stop('host');
				return Response.json(gpu.status());
			default:
				return new Response('Not found', { status: 404 });
		}
	};
}
