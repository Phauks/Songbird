import { describe, expect, it } from 'vitest';
import type { UploadSearch } from '../ports.ts';
import { mergeFound, parseYouTubeSearch, searchInOrder, uploadSeconds, youtubeQueries, youtubeSearchBody, YOUTUBE_VIDEOS_ONLY } from './youtube-search.ts';

/** One video as the search reply lists it (the fields yt-dlp reads, `_extract_video` in _tab.py). */
function video(id: string, title: string, channel: string, length: string | null) {
	return {
		videoRenderer: {
			videoId: id,
			title: { runs: [{ text: title }] },
			ownerText: { runs: [{ text: channel }] },
			...(length ? { lengthText: { simpleText: length } } : {})
		}
	};
}

const reply = (items: unknown[]) => ({
	contents: { twoColumnSearchResultsRenderer: { primaryContents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: items } }, { continuationItemRenderer: {} }] } } } }
});

describe('youtubeQueries', () => {
	// The same cases as the worker's test (processor/src/youtube.rs queries_name_the_topic_channel).
	it('names the Topic channel, and asks for the music video first in video mode', () => {
		expect(youtubeQueries('Bohemian Rhapsody', 'Queen', false)).toEqual(['Queen Bohemian Rhapsody', 'Queen - Topic Bohemian Rhapsody', 'Queen Bohemian Rhapsody topic']);
		const withVideo = youtubeQueries('Bohemian Rhapsody', 'Queen', true);
		expect(withVideo[0]).toBe('Queen Bohemian Rhapsody official music video');
		expect(withVideo).toHaveLength(4);
	});
});

describe('youtubeSearchBody', () => {
	it('asks the web client for videos only', () => {
		expect(youtubeSearchBody('Queen Bohemian Rhapsody', '2.20260708.00.00')).toEqual({
			context: { client: { clientName: 'WEB', clientVersion: '2.20260708.00.00', hl: 'en' } },
			query: 'Queen Bohemian Rhapsody',
			params: YOUTUBE_VIDEOS_ONLY
		});
	});
});

describe('uploadSeconds', () => {
	it('reads minutes and hours', () => {
		expect(uploadSeconds('3:32')).toBe(212);
		expect(uploadSeconds('1:02:03')).toBe(3723);
		expect(uploadSeconds('0:07')).toBe(7);
	});
	it('gives null for anything that is not a length', () => {
		expect(uploadSeconds('LIVE')).toBeNull();
		expect(uploadSeconds('')).toBeNull();
		expect(uploadSeconds('3:3x')).toBeNull();
		expect(uploadSeconds('1:2:3:4')).toBeNull();
	});
});

describe('parseYouTubeSearch', () => {
	it('reads each video in order, and skips what is not a video', () => {
		const found = parseYouTubeSearch(
			reply([
				video('fJ9rUzIMcZQ', 'Queen – Bohemian Rhapsody (Official Video Remastered)', 'Queen Official', '5:59'),
				{ channelRenderer: { channelId: 'UCiMhD4jzUqG-IgPzUmmytRQ' } },
				{ videoRenderer: { videoId: 'not an id', title: { simpleText: 'Bad' } } },
				video('axAtWjn3MfI', 'Bohemian Rhapsody', 'Queen - Topic', '5:55')
			]),
			'Queen Bohemian Rhapsody'
		);
		expect(found).toEqual([
			{ id: 'fJ9rUzIMcZQ', title: 'Queen – Bohemian Rhapsody (Official Video Remastered)', channel: 'Queen Official', duration: 359, query: 'Queen Bohemian Rhapsody' },
			{ id: 'axAtWjn3MfI', title: 'Bohemian Rhapsody', channel: 'Queen - Topic', duration: 355, query: 'Queen Bohemian Rhapsody' }
		]);
	});

	it('reads plain text, the byline and a length in seconds too', () => {
		const item = { videoRenderer: { videoId: 'axAtWjn3MfI', title: { simpleText: 'Song' }, longBylineText: { runs: [{ text: 'Some' }, { text: ' Channel' }] }, lengthSeconds: '200' } };
		expect(parseYouTubeSearch(reply([item]), 'q')).toEqual([{ id: 'axAtWjn3MfI', title: 'Song', channel: 'Some Channel', duration: 200, query: 'q' }]);
	});

	it('keeps a live video with no length, which the matcher then drops', () => {
		expect(parseYouTubeSearch(reply([video('axAtWjn3MfI', 'Live now', 'Channel', null)]), 'q')[0].duration).toBeNull();
	});

	it('stops at the limit', () => {
		const many = Array.from({ length: 15 }, (_, i) => video(`aaaaaaaaa${String(i).padStart(2, '0')}`, `Song ${i}`, 'Channel', '3:00'));
		expect(parseYouTubeSearch(reply(many), 'q')).toHaveLength(10);
		expect(parseYouTubeSearch(reply(many), 'q', 3)).toHaveLength(3);
	});

	it('gives an empty list for a search with no results', () => {
		expect(parseYouTubeSearch(reply([]), 'q')).toEqual([]);
	});

	it('throws when the reply is not a search result, so the caller falls back', () => {
		expect(() => parseYouTubeSearch({ error: { code: 403 } }, 'q')).toThrow(/no search results list/);
		expect(() => parseYouTubeSearch('<html>', 'q')).toThrow();
		expect(() => parseYouTubeSearch(null, 'q')).toThrow();
		expect(() => parseYouTubeSearch({ contents: { twoColumnSearchResultsRenderer: {} } }, 'q')).toThrow();
	});
});

describe('mergeFound', () => {
	it('keeps each upload once, in the order found', () => {
		const a = { id: 'a', title: 'A', channel: 'C', duration: 1 };
		const b = { id: 'b', title: 'B', channel: 'C', duration: 1 };
		expect(mergeFound([[a, b], [{ ...b, title: 'B again' }, { id: 'c', title: 'C', channel: 'C', duration: 1 }]]).map((upload) => upload.title)).toEqual(['A', 'B', 'C']);
	});
});

describe('searchInOrder', () => {
	const answers = (id: string, titles: string[]): UploadSearch => ({ id, search: async () => titles.map((title) => ({ id: title, title, channel: '', duration: 1 })) });
	const fails = (id: string, why: string): UploadSearch => ({
		id,
		search: async () => {
			throw new Error(why);
		}
	});

	it('uses the first search that answers, also when it found nothing', async () => {
		expect((await searchInOrder([answers('relay', ['one']), answers('machine', ['two'])]).search('t', 'a', false)).map((upload) => upload.title)).toEqual(['one']);
		expect(await searchInOrder([answers('relay', []), answers('machine', ['two'])]).search('t', 'a', false)).toEqual([]);
	});

	it('hands over to the next search when one throws, and says why', async () => {
		const failed: string[] = [];
		const search = searchInOrder([fails('relay', 'YouTube answered 403'), answers('machine', ['two'])], (which, error) => failed.push(`${which.id}: ${String(error)}`));
		expect((await search.search('t', 'a', true)).map((upload) => upload.title)).toEqual(['two']);
		expect(failed).toEqual(['relay: Error: YouTube answered 403']);
		expect(search.id).toBe('relay+machine');
	});

	it('throws when no search answers', async () => {
		await expect(searchInOrder([fails('relay', 'refused'), fails('machine', 'no machine is running')]).search('t', 'a', false)).rejects.toThrow(/relay: Error: refused; machine: Error: no machine is running/);
		await expect(searchInOrder([]).search('t', 'a', false)).rejects.toThrow(/No YouTube search is set up/);
	});
});
