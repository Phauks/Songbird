// Names and notes of the host screen places (src/lib/core/host/places.ts), in the host's language.
import type { PlaceId } from '#lib/core/host/places.ts';
import { m } from '#lib/paraglide/messages.js';

/** The name of each place on the side menu and bottom bar. */
export function placeName(place: PlaceId): string {
	return {
		tonight: m.host_place_tonight,
		songs: m.host_place_songs,
		sound: m.host_place_sound,
		tv: m.host_place_tv,
		games: m.host_place_games,
		setup: m.host_place_setup
	}[place]();
}

/** The line under a place's title. */
export function placeNote(place: PlaceId): string {
	return {
		tonight: m.host_place_tonight_note,
		songs: m.host_place_songs_note,
		sound: m.host_place_sound_note,
		tv: m.host_place_tv_note,
		games: m.host_place_games_note,
		setup: m.host_place_setup_note
	}[place]();
}
