import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { FactPicker, FactsProvider } from '../../src/lib/core/ports.ts';
import { emptyRoom, type RoomState } from '../../src/lib/core/room/queue.ts';
import { makeFact, type SongFacts } from '../../src/lib/core/songs/facts.ts';
import { DEMO_SONGS } from '../../src/lib/core/songs/songs.ts';
import { RoomFacts, type FactShelf } from '../src/facts.ts';
import type { Host } from '../src/host.ts';

const ORIGIN = 'https://songbird.trevorgoldsmith.dev';
const [one, two] = DEMO_SONGS;

function shelf(): FactShelf & { kept: Map<string, SongFacts> } {
	const kept = new Map<string, SongFacts>();
	return {
		kept,
		savedFacts: async (id) => kept.get(id) ?? null,
		saveFacts: async (facts) => void kept.set(facts.song.id, facts),
		factLibrary: async () => [...kept.values()]
	};
}

function roomWith(): RoomState {
	const entry = { id: 'e1', song: one, singer: 'Ana', round: 0, addedAt: 0 };
	return { ...emptyRoom('ROOM1'), queue: [entry] };
}

const story = makeFact(one.id, 'wikipedia', { text: 'A story.', kind: 'story', about: 'song', sourceName: 'Wikipedia', sourceUrl: 'https://en.wikipedia.org/wiki/X' });

describe('song facts in the room', () => {
	it('collects facts once for a song in the room, keeps them, and shares a run between screens', async () => {
		let calls = 0;
		const provider: FactsProvider = {
			id: 'wikipedia',
			name: 'Wikipedia',
			needsKey: false,
			factsFor: async () => {
				calls++;
				return { facts: [story], ids: { wikipedia: 'X' } };
			}
		};
		const kept = shelf();
		const facts = new RoomFacts(async () => kept, [provider], undefined, null);
		const room = roomWith();
		const ask = () => facts.handle(new Request(`${ORIGIN}/api/facts?song=${one.id}`), new URL(`${ORIGIN}/api/facts?song=${one.id}`), room, async () => false);
		const [a, b] = await Promise.all([ask(), ask()]);
		expect(((await a.json()) as { facts: unknown[] }).facts).toHaveLength(1);
		expect(((await b.json()) as { facts: unknown[] }).facts).toHaveLength(1);
		expect(calls).toBe(1);
		expect(kept.kept.get(one.id)?.ids).toEqual({ wikipedia: 'X' });
		await ask();
		expect(calls).toBe(1);

		// A song the room does not hold is never looked up.
		const other = await facts.handle(new Request(`${ORIGIN}/api/facts?song=${two.id}`), new URL(`${ORIGIN}/api/facts?song=${two.id}`), room, async () => false);
		expect(other.status).toBe(404);
		// Only the host can ask the sources again.
		const refresh = new URL(`${ORIGIN}/api/facts/refresh?song=${one.id}`);
		expect((await facts.handle(new Request(refresh, { method: 'POST' }), refresh, room, async () => false)).status).toBe(403);
		expect((await facts.handle(new Request(refresh, { method: 'POST' }), refresh, room, async () => true)).status).toBe(200);
		expect(calls).toBe(2);
	});

	it('collects ahead for the queue, and gives the idle channel facts the host did not hide', async () => {
		const kept = shelf();
		const provider: FactsProvider = { id: 'wikipedia', name: 'Wikipedia', needsKey: false, factsFor: async () => ({ facts: [story], ids: {} }) };
		const facts = new RoomFacts(async () => kept, [provider], undefined, null);
		const room = roomWith();
		await facts.ahead(room);
		expect(kept.kept.has(one.id)).toBe(true);
		const url = new URL(`${ORIGIN}/api/facts/library?count=5`);
		const shown = (await (await facts.handle(new Request(url), url, room, async () => false)).json()) as { items: unknown[] };
		expect(shown.items).toHaveLength(1);
		const hidden = (await (await facts.handle(new Request(url), url, { ...room, hiddenFacts: [story.id] }, async () => false)).json()) as { items: unknown[] };
		expect(hidden.items).toHaveLength(0);
	});

	it('keeps facts in the host\'s own object, for every room of that host', async () => {
		const response = await SELF.fetch(`${ORIGIN}/host`, { method: 'POST', redirect: 'manual', headers: { 'cf-connecting-ip': '10.0.2.1' } });
		const cookie = response.headers.getSetCookie().map((line) => line.split(';')[0]).find((line) => line.startsWith('songbird_room='))!;
		const code = cookie.split('=')[1];
		// A song not in the room: no lookup, from any device.
		expect((await SELF.fetch(`${ORIGIN}/api/facts?song=${one.id}`, { headers: { cookie } })).status).toBe(404);
		const hostName = await runInDurableObject(env.ROOMS.get(env.ROOMS.idFromName(code)), async (_room, state) => state.storage.get<string>('host'));
		const host = env.HOSTS.get(env.HOSTS.idFromName(hostName!)) as unknown as DurableObjectStub<Host>;
		await host.saveFacts({ song: one, fetchedAt: 1, ids: {}, facts: [story] });
		const library = (await (await SELF.fetch(`${ORIGIN}/api/facts/library`, { headers: { cookie } })).json()) as { items: { fact: { id: string } }[] };
		expect(library.items.map((item) => item.fact.id)).toEqual([story.id]);
	});

	it('adds story facts the article backs up, once a machine can pick them, and keeps them on a retry', async () => {
		const kept = shelf();
		const provider: FactsProvider = { id: 'wikipedia', name: 'Wikipedia', needsKey: false, factsFor: async () => ({ facts: [story], ids: { wikipedia: 'X' } }) };
		const article = `${'The band played on. '.repeat(40)}The song was written in ten minutes on a train to Hull in 1984.`;
		let machine = false;
		let asked = 0;
		const picker: FactPicker = {
			id: 'gemma4-e4b',
			pick: async () => {
				if (!machine) return null;
				asked++;
				return [
					{ text: 'The band wrote the whole song in ten minutes while riding a train to Hull.', quote: 'written in ten minutes on a train to Hull' },
					{ text: 'The song was played at the moon landing in 1969, which nobody expected.', quote: 'played at the moon landing' }
				];
			}
		};
		let now = 1_000_000;
		const facts = new RoomFacts(async () => kept, [provider], undefined, picker, async () => article);
		const room = roomWith();
		await facts.ahead(room, now);
		// No machine yet: the base facts are kept and the song waits for story facts.
		expect(kept.kept.get(one.id)?.facts).toEqual([story]);
		expect(kept.kept.get(one.id)?.stories).toBeUndefined();
		machine = true;
		await facts.ahead(room, (now += 60_000));
		expect(asked).toBe(0); // Tried a minute ago: not yet.
		await facts.ahead(room, (now += 5 * 60_000));
		expect(asked).toBe(1);
		const saved = kept.kept.get(one.id)!;
		expect(saved.stories?.model).toBe('gemma4-e4b');
		// The made-up fact has no quote in the article, so only the true one is kept, first.
		expect(saved.facts.map((fact) => fact.text)).toEqual(['The band wrote the whole song in ten minutes while riding a train to Hull.', 'A story.']);
		expect(saved.facts[0]).toMatchObject({ kind: 'story', sourceName: 'Wikipedia', license: 'CC BY-SA 4.0', reworded: true });
		await facts.ahead(room, (now += 5 * 60_000));
		expect(asked).toBe(1);
		// The host turns the source off: nothing is asked.
		const off = { ...room, facts: { ...room.facts, sources: { ...room.facts.sources, stories: false } } };
		kept.kept.set(one.id, { ...saved, stories: undefined });
		await facts.ahead(off, now + 5 * 60_000);
		expect(asked).toBe(1);
	});

	it('picks story facts by simple rules when no model is set, word for word', async () => {
		const kept = shelf();
		const provider: FactsProvider = { id: 'wikipedia', name: 'Wikipedia', needsKey: false, factsFor: async () => ({ facts: [story], ids: { wikipedia: 'X' } }) };
		const article = `Lead text.\n\n== Background ==\n${'The band played on and on. '.repeat(40)}\nThe song was originally written in only ten minutes on a train to Hull.\n`;
		const facts = new RoomFacts(async () => kept, [provider], undefined, undefined, async () => article);
		await facts.ahead(roomWith());
		const saved = kept.kept.get(one.id)!;
		expect(saved.stories?.model).toBe('rules');
		expect(saved.facts[0]).toMatchObject({ text: 'The song was originally written in only ten minutes on a train to Hull.', kind: 'story', sourceName: 'Wikipedia' });
		expect(saved.facts[0].reworded).toBeUndefined();
	});
});
