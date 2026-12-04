/**
 * Song search for the relay: Deezer first (no key needed), then MusicBrainz if Deezer fails
 * (Trevor, 2026-12-03), then the sample list. One per Worker instance, so Deezer's chart and
 * MusicBrainz's pacing carry over between requests. The adapters still live in box/ and move
 * here when box/ is removed (plan step 6).
 */
import { DeezerCatalog } from '../../box/catalog-deezer.ts';
import { MusicBrainzCatalog } from '../../box/catalog-musicbrainz.ts';
import type { CatalogProvider } from '../../src/lib/core/ports.ts';
import { firstWorking } from '../../src/lib/core/songs/catalog.ts';
import { demoCatalog } from '../../src/lib/core/songs/demo-catalog.ts';

export const catalog: CatalogProvider = firstWorking([new DeezerCatalog(), new MusicBrainzCatalog(''), demoCatalog]);
