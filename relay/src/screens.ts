/**
 * The room's /api/screens: screens that show the Soundstage by themselves, added by the code they
 * show (rules in src/lib/core/screens/screens.ts; each screen's own object is src/screen.ts). Host
 * only.
 *
 *   GET    /api/screens             { screens: ScreenInfo[] }, the host's screens, each with `online`
 *   POST   /api/screens             { code }: adds the screen showing that code
 *   POST   /api/screens/<id>        { name }: renames it
 *   DELETE /api/screens/<id>        removes it: it leaves the room and shows a code again
 *   POST   /api/screens/sound       { id, on }: turns the song on or off on one sound output, a
 *                                   screen by its id or a Soundstage or host screen by its output
 *                                   id (src/lib/core/screens/outputs.ts)
 *
 * Every answer is { screens, outputs }: `outputs` lists the screens and every Soundstage and host
 * screen open now, with whether each plays the song and its delay.
 *
 * The room makes a screen key for each screen it lets in and keeps only its hash (`screenKeys`),
 * as it does with the host key. That key opens the Soundstage socket and lets that screen read the
 * pictures and photos the Soundstage shows, and nothing else. The host's own object remembers each
 * screen (src/host.ts), so when the host starts another room the screens are invited to it with
 * new keys (`inviteRemembered`).
 */
import { hashSecret, sameHash } from '../../src/lib/core/joining/relay.ts';
import { parseScreenName, readPairCode, screenNameFrom, type ScreenInfo } from '../../src/lib/core/screens/screens.ts';
import { parseSoundChange, type OutputInfo } from '../../src/lib/core/screens/outputs.ts';
import type { Host } from './host.ts';
import type { Env } from './index.ts';
import { screenObject, takeScreenCode } from './screen.ts';

export const SCREENS_PATH = /^\/api\/screens(?:\/([0-9a-f]{64}|sound))?$/;

/** What the room gives this part. */
export interface ScreensRoom {
	env: Env;
	storage: Pick<DurableObjectStorage, 'get' | 'put'>;
	/** The relay code: the name screens use to find the room. */
	code(): Promise<string>;
	host(): Promise<DurableObjectStub<Host>>;
	/** The host's name (a hash of the host cookie), as screens keep their owner. */
	owner(): Promise<string>;
	/** Whether that screen has a Soundstage socket open now. */
	online(id: string): boolean;
	/** Closes that screen's Soundstage sockets. */
	disconnect(id: string): void;
	/** The sound outputs open now, with the remembered screens (RoomScreens.outputs). */
	outputs(remembered: readonly ScreenInfo[]): OutputInfo[];
	/** Turns the song on or off on one output opened with the host key, and lines the others up again. */
	setSound(id: string, on: boolean, screen: boolean): Promise<void>;
}

export class RoomScreenKeys {
	constructor(private readonly room: ScreensRoom) {}

	async handle(request: Request, id: string | undefined, isHost: () => Promise<boolean>): Promise<Response> {
		if (!(await isHost())) return Response.json({ error: 'host-only' }, { status: 403 });
		const host = await this.room.host();
		if (!id && request.method === 'GET') return this.list(host);
		if (!id && request.method === 'POST') {
			const body = (await request.json().catch(() => null)) as { code?: unknown } | null;
			const code = readPairCode(body?.code);
			if (!code) return Response.json({ error: 'code' }, { status: 400 });
			const screen = await takeScreenCode(this.room.env, code);
			if (!screen) {
				// A code is four digits and good for ten minutes, so wrong tries are counted per
				// address (PAIR_LIMIT, 5 a minute): at most 50 of the 10,000 codes can be tried
				// while one code is good, and no host can take over the screens waiting elsewhere by
				// trying every code (our own arithmetic). A typing mistake or two stays under it.
				const visitor = request.headers.get('cf-connecting-ip') ?? 'unknown';
				if (!(await this.room.env.PAIR_LIMIT.limit({ key: visitor })).success) return Response.json({ error: 'busy' }, { status: 429 });
				return Response.json({ error: 'code' }, { status: 404 });
			}
			const key = await this.keyFor(screen);
			const name = (await screenObject(this.room.env, screen).pair(await this.room.owner(), await this.room.code(), key)) || screenNameFrom('');
			await host.addScreen({ id: screen, name });
			return this.list(host);
		}
		if (id === 'sound' && request.method === 'POST') {
			const change = parseSoundChange(await request.json().catch(() => null));
			if (!change) return Response.json({ error: 'sound' }, { status: 400 });
			const screen = (await host.screens()).some((s) => s.id === change.id);
			if (screen) await host.setScreenSound(change.id, change.on);
			await this.room.setSound(change.id, change.on, screen);
			return this.list(host);
		}
		if (id === 'sound') return new Response('Method not allowed', { status: 405 });
		if (id && request.method === 'POST') {
			const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
			const name = parseScreenName(body?.name);
			if (!name) return Response.json({ error: 'name' }, { status: 400 });
			await host.renameScreen(id, name);
			return this.list(host);
		}
		if (id && request.method === 'DELETE') {
			await host.forgetScreen(id);
			await this.forgetKey(id);
			await screenObject(this.room.env, id).release(await this.room.owner());
			this.room.disconnect(id);
			return this.list(host);
		}
		return new Response('Method not allowed', { status: 405 });
	}

	/** Whether a screen the host added plays the song (ScreenInfo.sound; on unless turned off). */
	async soundFor(id: string): Promise<boolean> {
		return (await (await this.room.host()).screens()).find((s) => s.id === id)?.sound !== false;
	}

	/** The screen whose key this is, or null. */
	async screenFor(given: string): Promise<string | null> {
		if (!given) return null;
		const hash = await hashSecret(given);
		for (const [id, kept] of Object.entries(await this.keys())) if (sameHash(hash, kept)) return id;
		return null;
	}

	/**
	 * A room just started: each screen its host remembers is asked in with a new key. A screen
	 * another host has added since is forgotten here.
	 */
	async inviteRemembered(): Promise<void> {
		const host = await this.room.host();
		const owner = await this.room.owner();
		const code = await this.room.code();
		for (const screen of await host.screens()) {
			const key = await this.keyFor(screen.id);
			if (await screenObject(this.room.env, screen.id).rejoin(owner, code, key)) continue;
			await host.forgetScreen(screen.id);
			await this.forgetKey(screen.id);
		}
	}

	private async list(host: DurableObjectStub<Host>): Promise<Response> {
		const remembered = await host.screens();
		const screens: ScreenInfo[] = remembered.map((screen) => ({ ...screen, online: this.room.online(screen.id) }));
		return Response.json({ screens, outputs: this.room.outputs(remembered) });
	}

	private async keyFor(id: string): Promise<string> {
		const key = randomKey();
		await this.room.storage.put('screenKeys', { ...(await this.keys()), [id]: await hashSecret(key) });
		return key;
	}

	private async forgetKey(id: string): Promise<void> {
		const keys = await this.keys();
		delete keys[id];
		await this.room.storage.put('screenKeys', keys);
	}

	private async keys(): Promise<Record<string, string>> {
		return (await this.room.storage.get<Record<string, string>>('screenKeys')) ?? {};
	}
}

function randomKey(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
