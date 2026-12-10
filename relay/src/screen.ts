/**
 * One screen that shows the Soundstage by itself, such as a TV's browser or a game console (rules
 * in src/lib/core/screens/screens.ts). Named `screen:<hash of the screen's cookie id>`. The same
 * class also keeps each waiting code, as an object named `code:<digits>`, so a code typed on the
 * host screen finds its screen.
 *
 * A screen keeps:
 * - `owner`: the host (a hash of the host cookie, as src/host.ts is named) that added it last;
 * - `room` and `key`: the room it is to show now and the screen key for that room, which opens the
 *   Soundstage only (`admit` in src/lib/core/room/hub.ts);
 * - `code` and `codeUntil`: the code it shows while it waits;
 * - `name`: a first name from its browser, for the host's list.
 *
 * The screen's page asks every SHOW_POLL_MS (src/index.ts, GET /api/screen): it gets its code, or
 * the room key once a host added it or once its owner starts another room.
 */
import { DurableObject } from 'cloudflare:workers';
import { newPairCode, PAIR_CODE_TTL_MS, pairCodeExpired, type ShowAnswer } from '../../src/lib/core/screens/screens.ts';
import type { Env } from './index.ts';

/** Tries at a free code before giving up for this ask (10,000 codes; each lives 10 minutes). */
const CODE_TRIES = 8;

interface ScreenState {
	owner?: string;
	room?: string;
	key?: string;
	code?: string;
	codeUntil?: number;
	name?: string;
}

export class Screen extends DurableObject<Env> {
	/**
	 * The screen's page asks what to show. `self` is this screen's id (an object does not know its
	 * own name) and `name` a first name from its browser.
	 */
	async answer(self: string, name: string, now = Date.now()): Promise<ShowAnswer & { room?: string }> {
		const state = await this.read();
		const before = JSON.stringify(state);
		if (state.room && state.key) {
			const stub = this.env.ROOMS.get(this.env.ROOMS.idFromName(state.room));
			if (await stub.isOpen()) return { kind: 'room', key: state.key, room: state.room };
			delete state.room;
			delete state.key;
		}
		state.name = name;
		if (!state.code || !state.codeUntil || pairCodeExpired(state.codeUntil, now)) {
			const until = now + PAIR_CODE_TTL_MS;
			delete state.code;
			for (let attempt = 0; attempt < CODE_TRIES && !state.code; attempt++) {
				const code = newPairCode(randomBelow);
				if (await codeSlot(this.env, code).claimCode(self, until, now)) {
					state.code = code;
					state.codeUntil = until;
				}
			}
		}
		// The page asks every 2 s (SHOW_POLL_MS); storage is written only when something changed.
		if (JSON.stringify(state) !== before) await this.ctx.storage.put('screen', state);
		if (!state.code || !state.codeUntil) throw new Error('No free code');
		return { kind: 'code', code: state.code, expiresAt: state.codeUntil };
	}

	/** A host typed this screen's code: it is theirs now and shows their room. */
	async pair(owner: string, room: string, key: string): Promise<string> {
		const state = await this.read();
		await this.ctx.storage.put('screen', { owner, room, key, name: state.name } satisfies ScreenState);
		return state.name ?? '';
	}

	/** The owner started another room: show it. False when another host has the screen now. */
	async rejoin(owner: string, room: string, key: string): Promise<boolean> {
		const state = await this.read();
		if (state.owner !== owner) return false;
		await this.ctx.storage.put('screen', { ...state, room, key } satisfies ScreenState);
		return true;
	}

	/** The owner removed the screen: it goes back to showing a code, for anyone. */
	async release(owner: string): Promise<void> {
		const state = await this.read();
		if (state.owner !== owner) return;
		await this.ctx.storage.put('screen', { name: state.name } satisfies ScreenState);
	}

	/** As a code's object: keeps the code for `screen` unless another screen holds it still. */
	async claimCode(screen: string, until: number, now = Date.now()): Promise<boolean> {
		const held = await this.ctx.storage.get<{ screen: string; until: number }>('code');
		if (held && held.screen !== screen && !pairCodeExpired(held.until, now)) return false;
		await this.ctx.storage.put('code', { screen, until });
		return true;
	}

	/** As a code's object: the screen it names, once; null when there is none or it ran out. */
	async takeCode(now = Date.now()): Promise<string | null> {
		const held = await this.ctx.storage.get<{ screen: string; until: number }>('code');
		await this.ctx.storage.delete('code');
		return held && !pairCodeExpired(held.until, now) ? held.screen : null;
	}

	private async read(): Promise<ScreenState> {
		return (await this.ctx.storage.get<ScreenState>('screen')) ?? {};
	}
}

/** The object for a screen, by its id (a hash of its cookie). */
export function screenObject(env: Env, id: string): DurableObjectStub<Screen> {
	return env.SCREENS.get(env.SCREENS.idFromName(`screen:${id}`));
}

function codeSlot(env: Env, code: string): DurableObjectStub<Screen> {
	return env.SCREENS.get(env.SCREENS.idFromName(`code:${code}`));
}

/** The screen a typed code names, once, or null. */
export function takeScreenCode(env: Env, code: string): Promise<string | null> {
	return codeSlot(env, code).takeCode();
}

function randomBelow(below: number): number {
	const limit = Math.floor(256 / below) * below;
	const byte = new Uint8Array(1);
	do crypto.getRandomValues(byte);
	while (byte[0] >= limit);
	return byte[0] % below;
}
