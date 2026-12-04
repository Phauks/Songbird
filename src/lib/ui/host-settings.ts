// The words "Find a setting" searches on the host screen: each card's title, then the names of
// the settings inside it, as the cards show them (messages/en.json, so they follow the language).
// Rules for matching and the place of each card are in src/lib/core/host/places.ts.
import type { PlaceId, SettingWords } from '#lib/core/host/places.ts';
import { m } from '#lib/paraglide/messages.js';

export function settingWords(): SettingWords[] {
	return [
		{ card: 'queue', words: [m.admin_queue_title()] },
		{ card: 'problems', words: [m.problems_title()] },
		{ card: 'mix', words: [m.admin_mix_title(), m.admin_mix_original(), m.admin_mix_key(), m.admin_mix_tempo()] },
		{ card: 'singerDevices', words: [m.admin_mics_title()] },
		{ card: 'guestPhotos', words: [m.photos_title(), m.photos_allow(), m.photos_show_names(), m.photos_gate()] },
		{ card: 'addSong', words: [m.host_search_title()] },
		{ card: 'library', words: [m.libpanel_title(), m.libpanel_tab_favorites(), m.libpanel_tab_nights()] },
		{
			card: 'suggestions',
			words: [
				m.admin_tab_suggestions(),
				m.admin_suggest_phones(),
				m.admin_suggest_sources(),
				m.admin_suggest_remember(),
				m.admin_suggest_keys(),
				m.admin_suggest_lfm(),
				m.admin_suggest_lb(),
				m.admin_suggest_wd(),
				m.admin_suggest_prepare()
			]
		},
		{ card: 'even', words: [m.sound_title(), m.sound_even_title(), m.sound_how_loud()] },
		{ card: 'keyTempo', words: [m.keytempo_title(), m.keytempo_enabled(), m.keytempo_engine(), m.keytempo_key_range(), m.keytempo_ranges()] },
		{
			card: 'trims',
			words: [
				m.admin_trim_title(),
				m.admin_long_intros_label(),
				m.admin_long_breaks_label(),
				m.admin_count_in_label(),
				m.admin_fade_out(),
				m.admin_outro_fade(),
				m.admin_crossfade(),
				m.admin_drop_repeats(),
				m.admin_snap_bars(),
				m.admin_lead_in(),
				m.admin_phone_skips()
			]
		},
		{ card: 'audioProcessing', words: [m.audioproc_title()] },
		{ card: 'computerMics', words: [m.laptop_title(), m.laptop_audio_input(), m.laptop_check_delay()] },
		{ card: 'tvDisplay', words: [m.admin_display_title(), m.admin_show_lane(), m.admin_lane_style(), m.parts_view_label()] },
		{
			card: 'stageLook',
			words: [m.look_title(), m.look_background(), m.look_use_videos(), m.look_viz_title(), m.look_quality(), m.look_readability(), m.look_folder_title(), m.look_cycle()]
		},
		{ card: 'reading', words: [m.reading_title(), m.reading_font(), m.reading_presets()] },
		{ card: 'facts', words: [m.facts_title(), m.facts_between_songs(), m.facts_on_phones(), m.facts_strip_title(), m.facts_lyric_notes(), m.facts_sources()] },
		{ card: 'scoring', words: [m.admin_scoring_title(), m.admin_score_songs(), m.admin_how_strict(), m.admin_phone_mics(), m.admin_find_tune(), m.admin_octave_free(), m.admin_score_parts()] },
		{
			card: 'partyGames',
			words: [
				m.party_title(),
				m.battle_format(),
				m.battle_challenges(),
				m.party_awards(),
				m.party_between(),
				m.party_fairness(),
				m.party_same_speed(),
				m.party_no_guide(),
				m.party_vote_style(),
				m.party_rank_by(),
				m.twists_which()
			]
		},
		{ card: 'rentedGpu', words: [m.gpu_title(), m.gpu_use_title(), m.gpu_limits(), m.gpu_rent_from()] },
		{ card: 'storage', words: [m.storage_title(), m.storage_when(), m.storage_limit_title(), m.storage_delete_now()] },
		{ card: 'guestsJoining', words: [m.admin_guests_title()] },
		{ card: 'languages', words: [m.admin_languages_title(), m.admin_languages_host(), m.admin_languages_stage(), m.admin_languages_phones()] },
		{ card: 'controller', words: [m.pad_settings_title(), m.pad_settings_enabled(), m.pad_settings_glyphs(), m.pad_settings_confirm()] }
	];
}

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
