// Names of the host screen places (src/lib/core/host/places.ts), in the host's language.
import type { PlaceId } from '#lib/core/host/places.ts';
import { m } from '#lib/paraglide/messages.js';

/** The name of each place on the side menu and bottom bar. */
export function placeName(place: PlaceId): string {
	return {
		tonight: m.host_place_tonight,
		songs: m.host_place_songs,
		discover: m.host_place_discover,
		sound: m.host_place_sound,
		tv: m.host_place_tv,
		games: m.host_place_games,
		settings: m.host_place_settings,
		help: m.admin_help
	}[place]();
}

