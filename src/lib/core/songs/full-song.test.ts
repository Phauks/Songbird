import { describe, expect, it } from 'vitest';
import type { SongVideoFinder, VideoEmbedCheck } from '../ports.ts';
import {
	embedFromStatus,
	findFullSongVideo,
	fullSongEntryFresh,
	NO_VIDEO_RETRY_MS,
	parseFullSongAnswer,
	rankedVideoIds,
	youtubeIdFromUrl,
	youtubeIdsFromMusicBrainz,
	playerError,
	playerStopped,
	playerTime,
	youtubePlayerAddress
} from './full-song.ts';
import type { Song } from './songs.ts';

const SONG: Song = { id: 'deezer:3135556', title: 'Get Lucky', artist: 'Daft Punk', duration: 369, isrc: 'USQX91300108', colors: ['#000', '#fff'] };

describe('YouTube ids in addresses', () => {
	it('reads watch, music, short, embed and youtu.be links', () => {
		expect(youtubeIdFromUrl('https://www.youtube.com/watch?v=5NV6Rdv1a3I')).toBe('5NV6Rdv1a3I');
		expect(youtubeIdFromUrl('https://music.youtube.com/watch?v=4D7u5KF7SP8&feature=share')).toBe('4D7u5KF7SP8');
		expect(youtubeIdFromUrl('https://youtu.be/5NV6Rdv1a3I?t=3')).toBe('5NV6Rdv1a3I');
		expect(youtubeIdFromUrl('https://www.youtube.com/embed/5NV6Rdv1a3I')).toBe('5NV6Rdv1a3I');
		expect(youtubeIdFromUrl('https://m.youtube.com/shorts/5NV6Rdv1a3I')).toBe('5NV6Rdv1a3I');
	});

	it('ignores other sites, channels and odd ids', () => {
		expect(youtubeIdFromUrl('https://www.youtube.com/channel/UC123')).toBeNull();
		expect(youtubeIdFromUrl('https://example.com/watch?v=5NV6Rdv1a3I')).toBeNull();
		expect(youtubeIdFromUrl('https://www.youtube.com/watch?v=short')).toBeNull();
		expect(youtubeIdFromUrl('javascript:alert(1)')).toBeNull();
		expect(youtubeIdFromUrl('not a link')).toBeNull();
	});
});

describe('MusicBrainz links', () => {
	it('lists each YouTube video once, in order, and skips other links', () => {
		const answer = {
			recordings: [
				{
					relations: [
						{ type: 'free streaming', url: { resource: 'https://music.youtube.com/watch?v=4D7u5KF7SP8' } },
						{ type: 'free streaming', url: { resource: 'https://www.youtube.com/watch?v=5NV6Rdv1a3I' } },
						{ type: 'streaming', url: { resource: 'https://open.spotify.com/track/x' } }
					]
				},
				{ relations: [{ url: { resource: 'https://youtu.be/4D7u5KF7SP8' } }] },
				{}
			]
		};
		expect(youtubeIdsFromMusicBrainz(answer)).toEqual(['4D7u5KF7SP8', '5NV6Rdv1a3I']);
	});

	it('gives nothing for an answer with no recordings', () => {
		expect(youtubeIdsFromMusicBrainz({ error: 'Not Found' })).toEqual([]);
		expect(youtubeIdsFromMusicBrainz(null)).toEqual([]);
	});
});

describe('ranking search results', () => {
	it('puts the music video first, then the Topic upload, and drops other songs', () => {
		const found = [
			{ id: 'topicAAAAAA', title: 'Get Lucky', channel: 'Daft Punk - Topic', duration: 369 },
			{ id: 'videoBBBBBB', title: 'Daft Punk - Get Lucky (Official Video)', channel: 'Daft Punk', duration: 368 },
			{ id: 'coverCCCCCC', title: 'Get Lucky (Cover)', channel: 'Someone', duration: 369 },
			{ id: 'otherDDDDDD', title: 'Around the World', channel: 'Daft Punk - Topic', duration: 429 }
		];
		expect(rankedVideoIds(SONG, found)).toEqual(['videoBBBBBB', 'topicAAAAAA']);
	});
});

describe('oEmbed answers', () => {
	it('reads 200 as playable, 401 as blocked by the owner and 404 as gone', () => {
		expect(embedFromStatus(200)).toBe('ok');
		expect(embedFromStatus(401)).toBe('blocked');
		expect(embedFromStatus(404)).toBe('missing');
		expect(embedFromStatus(500)).toBe('unknown');
	});
});

function finder(id: string, answer: () => Promise<string[]>): SongVideoFinder & { asked: number } {
	const f = { id, asked: 0, find: () => (f.asked++, answer()) };
	return f;
}

function embeds(states: Record<string, 'ok' | 'blocked' | 'missing'>): VideoEmbedCheck & { checked: string[] } {
	const checked: string[] = [];
	return { checked, check: async (video) => (checked.push(video), states[video] ?? 'ok') };
}

describe('finding the video', () => {
	it('stops at the first finder with a playable video', async () => {
		const prep = finder('prep', async () => ['aaaaaaaaaaa']);
		const later = finder('machine', async () => ['bbbbbbbbbbb']);
		expect(await findFullSongVideo(SONG, [prep, later], embeds({}))).toEqual({ video: 'aaaaaaaaaaa', from: 'prep' });
		expect(later.asked).toBe(0);
	});

	it('skips videos their owners keep off other sites, and finders that fail', async () => {
		const broken = finder('musicbrainz', () => Promise.reject(new Error('offline')));
		const blocked = finder('prep', async () => ['aaaaaaaaaaa']);
		const search = finder('machine', async () => ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']);
		const check = embeds({ aaaaaaaaaaa: 'blocked', bbbbbbbbbbb: 'missing' });
		expect(await findFullSongVideo(SONG, [blocked, broken, search], check)).toEqual({ video: 'ccccccccccc', from: 'machine' });
		// A video already found blocked is not asked about twice.
		expect(check.checked).toEqual(['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc']);
	});

	it('tries only a few videos from each finder', async () => {
		const many = finder('machine', async () => ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']);
		const check = embeds({ aaaaaaaaaaa: 'blocked', bbbbbbbbbbb: 'blocked', ccccccccccc: 'blocked' });
		expect(await findFullSongVideo(SONG, [many], check)).toBeNull();
		expect(check.checked).toHaveLength(3);
	});
});

describe('kept answers', () => {
	it('keeps a video for the room and looks again for a song with none after a while', () => {
		expect(fullSongEntryFresh({ video: 'aaaaaaaaaaa', at: 0 }, 10 ** 12)).toBe(true);
		expect(fullSongEntryFresh({ video: null, at: 0 }, NO_VIDEO_RETRY_MS - 1)).toBe(true);
		expect(fullSongEntryFresh({ video: null, at: 0 }, NO_VIDEO_RETRY_MS)).toBe(false);
		expect(fullSongEntryFresh(undefined, 0)).toBe(false);
	});

	it('reads only a real video id from the room', () => {
		expect(parseFullSongAnswer({ video: '5NV6Rdv1a3I' })).toEqual({ video: '5NV6Rdv1a3I' });
		expect(parseFullSongAnswer({ video: '"><script>' })).toEqual({ video: null });
		expect(parseFullSongAnswer(null)).toEqual({ video: null });
	});
});

describe('the player address', () => {
	it("is YouTube's own player, starting at once, with this page's origin", () => {
		const address = new URL(youtubePlayerAddress('5NV6Rdv1a3I', 'https://songbird.example'));
		expect(address.origin + address.pathname).toBe('https://www.youtube.com/embed/5NV6Rdv1a3I');
		expect(address.searchParams.get('autoplay')).toBe('1');
		expect(address.searchParams.get('playsinline')).toBe('1');
		expect(address.searchParams.get('origin')).toBe('https://songbird.example');
		// Change recording's viewer waits for the host to press play.
		expect(new URL(youtubePlayerAddress('5NV6Rdv1a3I', 'https://songbird.example', { autoplay: false })).searchParams.get('autoplay')).toBe('0');
	});
});

describe('following the player', () => {
	it('reads the time from the player\'s own messages only', () => {
		expect(playerTime(JSON.stringify({ event: 'infoDelivery', info: { currentTime: 12.5 } }))).toBe(12.5);
		expect(playerTime(JSON.stringify({ event: 'infoDelivery', info: { volume: 3 } }))).toBeNull();
		expect(playerTime(JSON.stringify({ event: 'onReady' }))).toBeNull();
		expect(playerTime('not json')).toBeNull();
		expect(playerTime({ event: 'infoDelivery' })).toBeNull();
	});

	it('hears when the player stops or plays', () => {
		const state = (playerState: number) => JSON.stringify({ event: 'infoDelivery', info: { playerState } });
		expect(playerStopped(state(2))).toBe(true);
		expect(playerStopped(state(0))).toBe(true);
		expect(playerStopped(state(5))).toBe(true);
		expect(playerStopped(state(1))).toBe(false);
		expect(playerStopped(state(3))).toBe(false);
		expect(playerStopped(state(-1))).toBeNull();
		expect(playerStopped(JSON.stringify({ event: 'infoDelivery', info: { currentTime: 4 } }))).toBeNull();
		expect(playerStopped('not json')).toBeNull();
	});

	it('hears when the player cannot play the video', () => {
		expect(playerError(JSON.stringify({ event: 'onError', info: 150, channel: 'widget' }))).toBe(150);
		expect(playerError(JSON.stringify({ event: 'onReady', info: null }))).toBeNull();
		expect(playerError(JSON.stringify({ event: 'infoDelivery', info: { currentTime: 3 } }))).toBeNull();
		expect(playerError('not json')).toBeNull();
	});
});
