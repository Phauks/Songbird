/**
 * More about an artist or album, for their pages (src/lib/core/songs/about.ts): MusicBrainz finds
 * it from its Deezer page, or by exact name, and its Wikidata link names the Wikipedia article.
 * Requests go one a second per host with a day's cache, naming Songbird in the User-Agent, as
 * each service asks (relay/src/suggest-sources.ts PoliteFetch).
 */
import type { AboutProvider } from '../../src/lib/core/ports.ts';
import {
	aboutAlbumFromMusicBrainz,
	aboutArtistFromMusicBrainz,
	deezerPageFor,
	mbidFromUrlLookup,
	releaseGroupFromSearch,
	releaseGroupOf,
	withWikipedia,
	type About,
	type AboutFromMusicBrainz
} from '../../src/lib/core/songs/about.ts';
import { enwikiTitle, parseWdEntity } from '../../src/lib/core/songs/facts.ts';
import { PoliteFetch } from './suggest-sources.ts';

const MB = 'https://musicbrainz.org/ws/2';

export class OpenDataAbout implements AboutProvider {
	constructor(private readonly web = new PoliteFetch('https://github.com/Phauks/Songbird')) {}

	async artist(id: string, name: string): Promise<About | null> {
		const page = deezerPageFor(id);
		let mbid = page ? mbidFromUrlLookup(await this.web.json(`${MB}/url?fmt=json&inc=artist-rels&resource=${encodeURIComponent(page)}`), 'artist') : null;
		if (!mbid && name) mbid = await this.web.mbid(name);
		if (!mbid) return null;
		return this.#finish(aboutArtistFromMusicBrainz(await this.web.json(`${MB}/artist/${mbid}?fmt=json&inc=url-rels+genres`)));
	}

	async album(id: string, title: string, artist: string): Promise<About | null> {
		const page = deezerPageFor(id);
		let group: string | null = null;
		const release = page ? mbidFromUrlLookup(await this.web.json(`${MB}/url?fmt=json&inc=release-rels&resource=${encodeURIComponent(page)}`), 'release') : null;
		if (release) group = releaseGroupOf(await this.web.json(`${MB}/release/${release}?fmt=json&inc=release-groups`));
		if (!group && title && artist) {
			const query = encodeURIComponent(`releasegroup:"${title.replace(/["\\]/g, ' ')}" AND artist:"${artist.replace(/["\\]/g, ' ')}"`);
			group = releaseGroupFromSearch(await this.web.json(`${MB}/release-group?fmt=json&limit=5&query=${query}`), title, artist);
		}
		if (!group) return null;
		return this.#finish(aboutAlbumFromMusicBrainz(await this.web.json(`${MB}/release-group/${group}?fmt=json&inc=url-rels+genres`)));
	}

	async #finish(found: AboutFromMusicBrainz | null): Promise<About | null> {
		if (!found) return null;
		const about: About = { facts: found.facts, musicbrainzUrl: found.musicbrainzUrl };
		if (!found.wikidata) return about;
		const entity = parseWdEntity(await this.web.json(`https://www.wikidata.org/wiki/Special:EntityData/${found.wikidata}.json`), found.wikidata);
		const title = entity ? enwikiTitle(entity) : null;
		if (!title) return about;
		const summary = await this.web.json(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
		return withWikipedia(about, summary);
	}
}

export const about: AboutProvider = new OpenDataAbout();
