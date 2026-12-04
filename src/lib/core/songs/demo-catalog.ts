import type { CatalogProvider } from '../ports.ts';
import { DEMO_SONGS, findSong, searchSongs } from './songs.ts';

/** The placeholder catalogue as a CatalogProvider, until a real music source is chosen. */
export const demoCatalog: CatalogProvider = {
	id: 'demo',
	name: 'Sample songs',
	search: async (query) => searchSongs(query, DEMO_SONGS),
	get: async (id) => findSong(id)
};
