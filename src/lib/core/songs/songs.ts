import { foldForSearch, matchesAllWords } from '../languages/text.ts';

/**
 * A song as Songbird sees it, whatever catalogue it came from. Until song sourcing is decided,
 * the catalogue is the placeholder list below; later providers (Spotify, a local library) fill
 * the same shape.
 */
export interface Song {
	id: string;
	title: string;
	artist: string;
	/** Length in seconds, used for "about N minutes until you" estimates. */
	duration: number;
	/**
	 * The length is only a guess: a song added from a YouTube link no catalogue knows
	 * (youtube-link.ts), until song prep has downloaded it.
	 */
	guessedLength?: boolean;
	/** International Standard Recording Code, when the catalogue gives one (Spotify does). */
	isrc?: string;
	album?: string;
	/** Album art address (https), from the catalogue when it has one. */
	art?: string;
	/** Two colours for the placeholder art gradient until real album art is loaded. */
	colors: readonly [string, string];
}

/** Placeholder catalogue: invented titles, so nothing here stands for a real recording. */
export const DEMO_SONGS: readonly Song[] = [
	{ id: 'demo-01', title: 'Neon Harbor', artist: 'The Midnight Ferries', duration: 214, colors: ['#ff4f9a', '#5b2bff'] },
	{ id: 'demo-02', title: 'Paper Planets', artist: 'Lumen Avenue', duration: 198, colors: ['#ffb347', '#ff4f6d'] },
	{ id: 'demo-03', title: 'Copper Skies', artist: 'Hollow Pines', duration: 241, colors: ['#3ad1c6', '#2b5bff'] },
	{ id: 'demo-04', title: 'Saturday Static', artist: 'Velvet Arcade', duration: 187, colors: ['#c86bff', '#ff6b9e'] },
	{ id: 'demo-05', title: 'Lanterns Over Water', artist: 'Mira Sol', duration: 256, colors: ['#ffd166', '#ef476f'] },
	{ id: 'demo-06', title: 'Run the Red Lights', artist: 'Kite Engine', duration: 203, colors: ['#ff5e3a', '#7a1fff'] },
	{ id: 'demo-07', title: 'Glasshouse Heart', artist: 'Juniper & June', duration: 229, colors: ['#7bffb0', '#1f8fff'] },
	{ id: 'demo-08', title: 'Echoes in Aisle Nine', artist: 'The Supermarket Saints', duration: 176, colors: ['#ffe66d', '#4ecdc4'] },
	{ id: 'demo-09', title: 'Northbound Train', artist: 'Ada Calloway', duration: 268, colors: ['#9bb7ff', '#3d2bff'] },
	{ id: 'demo-10', title: 'Firefly Season', artist: 'Porchlight Choir', duration: 221, colors: ['#ffa94d', '#c2255c'] },
	{ id: 'demo-11', title: 'Duet for Two Strangers', artist: 'Ivy & the Lamplighters', duration: 247, colors: ['#ff8fab', '#6a4cff'] },
	{ id: 'demo-12', title: 'Mirrorball Monday', artist: 'Disco Librarians', duration: 195, colors: ['#e0aaff', '#ff4d6d'] }
];

export function findSong(id: string): Song | undefined {
	return DEMO_SONGS.find((song) => song.id === id);
}

/** Case- and accent-insensitive search on title and artist, in any script (text.ts). */
export function searchSongs(query: string, songs: readonly Song[] = DEMO_SONGS): Song[] {
	if (!foldForSearch(query)) return [...songs];
	return songs.filter((song) => matchesAllWords(`${song.title} ${song.artist}`, query));
}

/** One key per recording across catalogues: the ISRC when known, else the catalogue id. */
export function songKey(song: Pick<Song, 'id' | 'isrc'>): string {
	return song.isrc ? `isrc:${song.isrc.toUpperCase()}` : song.id;
}
