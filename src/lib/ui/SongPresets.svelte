<script lang="ts">
	// Song presets: four song levels at a tap (approved mixer mockup, 2026-12-04): Standard, No
	// vocals and Full song, then the host's own saved in this browser, and a Custom tile while the
	// levels match none of them. In Mixer they sit in the faders' card as short tiles, beside the
	// faders where there is room and above them where not (Trevor, 2026-12-06: "combine presets into
	// sliders area, recover space so all sliders can be seen without scroll").
	import type { MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import { MAX_LEVEL } from '#lib/core/sound/levels.ts';
	import { STEMS, SONG_PRESETS, SONG_PRESET_LEVELS, sameSongLevels, songLevels, type SongLevels, type SongPreset } from '#lib/core/sound/mixer.ts';
	import { mixPresets } from '#lib/client/mix-presets.svelte.ts';
	import PresetTiles from '#lib/ui/kit/PresetTiles.svelte';
	import MixPresetSheet from '#lib/ui/MixPresetSheet.svelte';
	import { partName } from '#lib/ui/mix-names.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const shown = STEMS;

	const BUILT_IN_NAMES: Record<SongPreset, () => string> = {
		standard: m.mix_preset_standard,
		noVocals: m.mix_preset_no_vocals,
		fullSong: m.mix_preset_full_song
	};

	function send(change: Partial<MixSettings>) {
		room?.send({ type: 'mix', mix: change });
	}

	let saving = $state(false);

	/** A level as a bar's height, 0 to 100, on the faders' own scale (to MAX_LEVEL). */
	const barLevel = (level: number) => (Math.max(0, Math.min(MAX_LEVEL, level)) / MAX_LEVEL) * 100;

	const songPresets = $derived([
		...SONG_PRESETS.map((id) => ({ id: `built:${id}`, name: BUILT_IN_NAMES[id](), detail: m.mix_preset_built_in(), levels: SONG_PRESET_LEVELS[id] })),
		...mixPresets.song.map((preset) => ({ id: `saved:${preset.name}`, name: preset.name, detail: m.mix_preset_saved(), levels: preset.levels }))
	]);
	const current = $derived(live ? songLevels(live.mix) : null);
	const matching = $derived(current ? songPresets.find((preset) => sameSongLevels(preset.levels, current)) : undefined);
	// Levels that match no preset are "Custom" (Trevor, 2026-12-04), shown as a tile of their own.
	const tiles = $derived([
		...songPresets.map((preset) => ({
			id: preset.id,
			name: preset.name,
			detail: preset.detail,
			bars: shown.map((key) => ({ level: barLevel(preset.levels[key]) })),
			on: preset.id === matching?.id
		})),
		...(current && !matching
			? [{ id: 'custom', name: m.mix_preset_custom_name(), detail: m.mix_preset_not_saved(), bars: shown.map((key) => ({ level: barLevel(current[key]) })), on: true }]
			: [])
	]);

	function pickSong(id: string) {
		const preset = songPresets.find((item) => item.id === id);
		if (!preset) return;
		send({ ...preset.levels });
	}

	function levelsLine(levels: SongLevels): string {
		return shown.map((key) => formatPercent(levels[key] / 100)).join(' · ');
	}
</script>

{#if live}
	<div class="presets">
		<span class="eyebrow" aria-hidden="true">{m.mix_song_presets()}</span>
		<PresetTiles label={m.mix_song_presets()} {tiles} onpick={pickSong} saveLabel={m.mix_save_preset()} onsave={() => (saving = true)} min="9rem" compact />
	</div>
{/if}

{#if saving && current}
	<MixPresetSheet
		title={m.mix_save_song_title()}
		keeps={shown.map((key) => m.mix_preset_line({ name: partName(key), level: formatPercent(current[key] / 100) }))}
		note={m.mix_song_built_in_note()}
		saved={mixPresets.song.map((preset) => ({ name: preset.name, detail: levelsLine(preset.levels) }))}
		onsave={(name) => mixPresets.saveSong({ name, levels: current })}
		ondelete={(name) => mixPresets.deleteSong(name)}
		onclose={() => (saving = false)}
	/>
{/if}

<style>
	.presets {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-width: 0;
	}
</style>
