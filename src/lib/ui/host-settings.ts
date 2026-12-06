// Names of the host screen places (src/lib/core/host/places.ts), in the host's language.
import type { PlaceId } from '#lib/core/host/places.ts';
import { m } from '#lib/paraglide/messages.js';

/** The name of each place on the side menu and bottom bar. */
export function placeName(place: PlaceId): string {
	return {
		queue: m.host_place_queue,
		songs: m.host_place_songs,
		discover: m.host_place_discover,
		mixer: m.host_place_mixer,
		mics: m.host_place_mics,
		tv: m.host_place_tv,
		games: m.host_place_games,
		settings: m.host_place_settings,
		help: m.admin_help
	}[place]();
}

