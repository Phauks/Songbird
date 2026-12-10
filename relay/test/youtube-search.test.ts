/**
 * The relay's YouTube search against stand-in answers (no request leaves the test): the request
 * it sends, how several queries become one list, and how a failure hands over to the machine.
 */
import { describe, expect, it } from 'vitest';
import type { UploadSearch } from '../../src/lib/core/ports.ts';
import { searchInOrder } from '../../src/lib/core/prep/youtube-search.ts';
import { loggedSearch, MachineSearch, YOUTUBE_SEARCH_PAUSE_MS, YouTubeSearch } from '../src/youtube-search.ts';

interface Upload {
	id: string;
	title: string;
	channel: string;
	length: string;
}

/** A search reply in the shape the youtube.com page gets. */
const reply = (uploads: Upload[]) => ({
	contents: {
		twoColumnSearchResultsRenderer: {
			primaryContents: {
				sectionListRenderer: {
					contents: [
						{
							itemSectionRenderer: {
								contents: uploads.map((upload) => ({
									videoRenderer: {
										videoId: upload.id,
										title: { runs: [{ text: upload.title }] },
										ownerText: { runs: [{ text: upload.channel }] },
										lengthText: { simpleText: upload.length }
									}
								}))
							}
						},
						{ continuationItemRenderer: {} }
					]
				}
			}
		}
	}
});

const TOPIC: Upload = { id: 'topicAAAAAA', title: 'Dancing Queen', channel: 'ABBA - Topic', length: '3:51' };
const VIDEO: Upload = { id: 'videoBBBBBB', title: 'ABBA - Dancing Queen (Official Music Video)', channel: 'ABBA', length: '3:52' };

interface Sent {
	url: string;
	method?: string;
	headers: Record<string, string>;
	body: { query: string; params: string; context: { client: { clientName: string; clientVersion: string } } };
}

function fakeFetch(answer: (query: string) => Response | Promise<Response>) {
	const sent: Sent[] = [];
	const send = (async (input: RequestInfo | URL, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body));
		sent.push({ url: String(input), method: init?.method, headers: init?.headers as Record<string, string>, body });
		return answer(body.query);
	}) as typeof fetch;
	return { sent, send };
}

describe("the relay's YouTube search", () => {
	it('sends the page\'s own search request for each query and merges what comes back', async () => {
		const { sent, send } = fakeFetch((query) => Response.json(reply(query.includes('Topic') ? [TOPIC] : [VIDEO, TOPIC])));
		const found = await new YouTubeSearch(send).search('Dancing Queen', 'ABBA', false);
		expect(sent.map((request) => request.body.query)).toEqual(['ABBA Dancing Queen', 'ABBA - Topic Dancing Queen', 'ABBA Dancing Queen topic']);
		const [first] = sent;
		expect(first.url).toBe('https://www.youtube.com/youtubei/v1/search?prettyPrint=false');
		expect(first.method).toBe('POST');
		expect(first.body.params).toBe('EgIQAfABAQ==');
		expect(first.body.context.client.clientName).toBe('WEB');
		expect(first.headers['x-youtube-client-name']).toBe('1');
		expect(first.headers['x-youtube-client-version']).toBe(first.body.context.client.clientVersion);
		expect(first.headers.origin).toBe('https://www.youtube.com');
		// Each upload once, the first query's first, with its length in seconds.
		expect(found).toEqual([
			{ id: 'videoBBBBBB', title: VIDEO.title, channel: 'ABBA', duration: 232, query: 'ABBA Dancing Queen' },
			{ id: 'topicAAAAAA', title: 'Dancing Queen', channel: 'ABBA - Topic', duration: 231, query: 'ABBA Dancing Queen' }
		]);
	});

	it('asks for the music video first in video mode', async () => {
		const { sent, send } = fakeFetch(() => Response.json(reply([])));
		expect(await new YouTubeSearch(send).search('Dancing Queen', 'ABBA', true)).toEqual([]);
		expect(sent[0].body.query).toBe('ABBA Dancing Queen official music video');
		expect(sent).toHaveLength(4);
	});

	it('uses the queries that answered when one fails', async () => {
		const { send } = fakeFetch((query) => (query.includes('Topic') ? new Response('no', { status: 500 }) : Response.json(reply([TOPIC]))));
		expect((await new YouTubeSearch(send).search('Dancing Queen', 'ABBA', false)).map((upload) => upload.id)).toEqual(['topicAAAAAA']);
	});

	it('fails when YouTube refuses or answers in another shape, then waits before it asks again', async () => {
		let now = 1000;
		const refused = fakeFetch(() => new Response('Too many requests', { status: 429 }));
		const search = new YouTubeSearch(refused.send, () => now);
		await expect(search.search('Dancing Queen', 'ABBA', false)).rejects.toThrow('answered 429');
		expect(refused.sent).toHaveLength(3);
		// Paused: it fails at once and sends nothing.
		await expect(search.search('Waterloo', 'ABBA', false)).rejects.toThrow('paused');
		expect(refused.sent).toHaveLength(3);
		now += YOUTUBE_SEARCH_PAUSE_MS;
		await expect(search.search('Waterloo', 'ABBA', false)).rejects.toThrow('answered 429');
		expect(refused.sent).toHaveLength(6);
		// A consent page or a changed reply is a failure, never "nothing found".
		const changed = fakeFetch(() => Response.json({ contents: {} }));
		await expect(new YouTubeSearch(changed.send).search('Dancing Queen', 'ABBA', false)).rejects.toThrow('no search results list');
	});
});

describe('the searches in order', () => {
	const machine = (found: unknown[] | null) => {
		const asked: unknown[] = [];
		const worker = found && {
			search: async (title: string, artist: string, video?: boolean) => {
				asked.push({ title, artist, video });
				return { found };
			}
		};
		return { asked, search: new MachineSearch(async () => worker) };
	};

	it("hands over to the running machine when the relay's search fails, and tells the log why", async () => {
		const lines: string[] = [];
		const relay = loggedSearch(new YouTubeSearch(fakeFetch(() => new Response('', { status: 403 })).send), (message, detail) => void lines.push(`${message}: ${detail}`));
		const { asked, search } = machine([{ id: 'topicAAAAAA', title: 'Dancing Queen', channel: 'ABBA - Topic', duration: 231 }]);
		const found = await searchInOrder([relay, search]).search('Dancing Queen', 'ABBA', true);
		expect(found.map((upload) => upload.id)).toEqual(['topicAAAAAA']);
		expect(asked).toEqual([{ title: 'Dancing Queen', artist: 'ABBA', video: true }]);
		expect(lines).toEqual(['youtube-search failed for "Dancing Queen": YouTube search from the relay answered 403']);
	});

	it('does not ask the machine when the relay answered, even with nothing', async () => {
		const relay: UploadSearch = { id: 'youtube-search', search: async () => [] };
		const { asked, search } = machine([]);
		expect(await searchInOrder([relay, search]).search('Dancing Queen', 'ABBA', false)).toEqual([]);
		expect(asked).toEqual([]);
	});

	it('fails when no machine is running and the relay cannot search', async () => {
		const relay: UploadSearch = {
			id: 'youtube-search',
			search: async () => {
				throw new Error('answered 403');
			}
		};
		await expect(searchInOrder([relay, machine(null).search]).search('Dancing Queen', 'ABBA', false)).rejects.toThrow('no rented machine is running');
	});
});
