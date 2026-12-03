import { isRoomCode } from '../src/lib/core/protocol.ts';
import { Room } from './room.ts';
import { APP_VERSION, PROTOCOL_VERSION, type VersionInfo } from '../src/lib/core/version.ts';

export { Room };

/** `/api/rooms/ABCD/socket?role=guest&name=Ana` opens a socket to room ABCD. */
const SOCKET_PATH = /^\/api\/rooms\/([A-Z]{4})\/socket$/;

export default {
	async fetch(request, env): Promise<Response> {
		const url = new URL(request.url);
		const match = SOCKET_PATH.exec(url.pathname);
		if (match) {
			const code = match[1];
			if (!isRoomCode(code)) return new Response('Unknown room code', { status: 404 });
			const forward = new URL(request.url);
			forward.searchParams.set('code', code);
			return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(new Request(forward, request));
		}
		if (url.pathname === '/api/version')
			return Response.json({ mode: 'website', app: APP_VERSION, protocol: PROTOCOL_VERSION } satisfies VersionInfo);
		if (url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
		return env.ASSETS.fetch(request);
	}
} satisfies ExportedHandler<Env>;
