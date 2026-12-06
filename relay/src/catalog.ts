/**
 * Song search for the relay: Deezer first (no key needed), then MusicBrainz if Deezer fails
 * (Trevor, 2026-12-03), then the sample list. One per Worker instance, so Deezer's chart and
 * MusicBrainz's pacing carry over between requests.
 */
import { DeezerCatalog } from './catalog-deezer.ts';
import { MusicBrainzCatalog } from './catalog-musicbrainz.ts';
import type { CatalogProvider } from '../../src/lib/core/ports.ts';
import { firstWorking } from '../../src/lib/core/songs/catalog.ts';
import { demoCatalog } from '../../src/lib/core/songs/demo-catalog.ts';

/** MusicBrainz, shared so its one-request-a-second pacing covers link lookups too (src/youtube-link.ts). */
export const musicBrainz = new MusicBrainzCatalog('');

export const catalog: CatalogProvider = firstWorking([new DeezerCatalog(), musicBrainz, demoCatalog]);
