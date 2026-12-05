<script lang="ts">
	// Admin's Mix card, laid out like an audio desk (approved mixer mockup, 2026-12-04,
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro). Song presets on top; then the song
	// faders on one scale with Key and Tempo strips beside them; then a card for each wired mic.
	// It leads the Sound place, and each part keeps its own settings folded under it: even volume
	// under Song, the key and tempo settings under Key and tempo, Mic setup under Mics (approved
	// "Sound with the mixer" mockup, Trevor 2026-12-04: "looks good!").
	// Only the faders change levels; the number under a fader mutes it. Trevor wants full control
	// of every stem, the vocals included.
	import type { MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDecimal, formatPercent, formatSigned } from '#lib/client/language.svelte.ts';
	import { ROUGH_BELOW_RATE, roughTempo, stepKey, stepRate } from '#lib/core/playback/key-tempo.ts';
	import { ranked } from '#lib/core/party/settings.ts';
	import {
		SONG_LEVELS,
		SONG_PRESETS,
		SONG_PRESET_LEVELS,
		isMuted,
		muteChange,
		sameSongLevels,
		songLevels,
		type SongLevel,
		type SongLevels,
		type SongPreset
	} from '#lib/core/sound/mixer.ts';
	import { mixPresets } from '#lib/client/mix-presets.svelte.ts';
	import { DEFAULT_PREP_SETTINGS, type PrepSettings } from '#lib/core/prep/prep.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SectionTitle from '#lib/ui/kit/SectionTitle.svelte';
	import Fold from '#lib/ui/kit/Fold.svelte';
	import PresetTiles from '#lib/ui/kit/PresetTiles.svelte';
	import Fader from '#lib/ui/kit/Fader.svelte';
	import FaderScale from '#lib/ui/kit/FaderScale.svelte';
	import MuteLevel from '#lib/ui/kit/MuteLevel.svelte';
	import StepStrip from '#lib/ui/kit/StepStrip.svelte';
	import MixPresetSheet from '#lib/ui/MixPresetSheet.svelte';
	import MicsSection from '#lib/ui/MicsSection.svelte';
	import EvenVolume from '#lib/ui/EvenVolume.svelte';
	import KeyTempoSettings from '#lib/ui/KeyTempoSettings.svelte';
	import AudioLines from '@lucide/svelte/icons/audio-lines';
	import Gauge from '@lucide/svelte/icons/gauge';
	import Drum from '@lucide/svelte/icons/drum';
	import Info from '@lucide/svelte/icons/info';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const FADER_HEIGHT = '15rem';

	// Lead and backing vocals have faders of their own only while the host has that split on
	// (Audio processing, /api/prep/settings); otherwise one Vocals fader holds every voice.
	let backingOn = $state(DEFAULT_PREP_SETTINGS.backing);
	$effect(() => {
		void fetch('/api/prep/settings')
			.then((response) => (response.ok ? (response.json() as Promise<Partial<PrepSettings>>) : null))
			.then((settings) => {
				if (settings) backingOn = (settings.separation ?? true) && (settings.backing ?? true);
			})
			.catch(() => {});
	});
	const shown = $derived(SONG_LEVELS.filter((key) => key !== 'backing' || backingOn));

	const CHANNELS: Record<SongLevel, () => string> = {
		vocals: () => (backingOn ? m.admin_mix_lead() : m.admin_mix_vocals()),
		backing: m.admin_mix_backing,
		drums: m.admin_mix_drums,
		bass: m.admin_mix_bass,
		guitar: m.admin_mix_guitar,
		piano: m.admin_mix_piano,
		other: m.admin_mix_other
	};

	/** One-word names for narrow screens, so a name never breaks inside a word (Trevor, 2026-12-05). */
	const SHORT: Record<SongLevel, () => string> = {
		vocals: () => (backingOn ? m.admin_mix_lead_short() : m.admin_mix_vocals()),
		backing: m.admin_mix_backing_short,
		drums: m.admin_mix_drums,
		bass: m.admin_mix_bass,
		guitar: m.admin_mix_guitar,
		piano: m.admin_mix_piano,
		other: m.admin_mix_other_short
	};

	const BUILT_IN_NAMES: Record<SongPreset, () => string> = {
		standard: m.mix_preset_standard,
		noVocals: m.mix_preset_no_vocals,
		fullSong: m.mix_preset_full_song
	};

	const keyTempo = $derived(live?.keyTempo ?? null);
	const keyOn = $derived(!!keyTempo?.enabled && keyTempo.key);
	const tempoOn = $derived(!!keyTempo?.enabled && keyTempo.tempo);
	const TARGET_NAMES: Record<number, () => string> = {
		[-20]: m.sound_target_quieter,
		[-18]: m.sound_target_standard,
		[-16]: m.sound_target_louder,
		[-14]: m.sound_target_loudest
	};
	const evenSummary = $derived(
		!live
			? ''
			: live.sound.evenVolume
				? m.mix_even_summary({ target: (TARGET_NAMES[live.sound.target] ?? m.sound_target_standard)() })
				: m.mix_even_off_summary()
	);
	const keyTempoSummary = $derived(
		!keyTempo?.enabled
			? m.mix_keytempo_off_summary()
			: m.mix_keytempo_summary({
					engine: keyTempo.engine === 'live' ? m.keytempo_engine_live() : m.keytempo_engine_light(),
					range: m.keytempo_semitones({ count: keyTempo.keyRange })
				})
	);

	function send(change: Partial<MixSettings>) {
		room?.send({ type: 'mix', mix: change });
	}

	let mixTimer: ReturnType<typeof setTimeout> | undefined;
	let pendingMix: Partial<MixSettings> = {};
	function setMix(change: Partial<MixSettings>) {
		pendingMix = { ...pendingMix, ...change };
		clearTimeout(mixTimer);
		// A fader fires many times a second; send the last value after a short pause.
		mixTimer = setTimeout(() => {
			send(pendingMix);
			pendingMix = {};
		}, 120);
	}

	function toggleMute(channel: string) {
		if (live) send(muteChange(live.mix, channel));
	}

	// ---- Song presets: the built-in ones, then the host's own from this browser.
	let saving = $state(false);

	const songPresets = $derived([
		...SONG_PRESETS.map((id) => ({ id: `built:${id}`, name: BUILT_IN_NAMES[id](), detail: m.mix_preset_built_in(), levels: SONG_PRESET_LEVELS[id] })),
		...mixPresets.song.map((preset) => ({ id: `saved:${preset.name}`, name: preset.name, detail: m.mix_preset_saved(), levels: preset.levels }))
	]);
	const current = $derived(live ? songLevels(live.mix) : null);
	const matching = $derived(current ? songPresets.find((preset) => sameSongLevels(preset.levels, current)) : undefined);
	// Levels that match no preset are "Custom" (Trevor, 2026-12-04), shown as a tile of their own.
	const songSummary = $derived(matching ? matching.name : m.mix_preset_custom_name());
	const tiles = $derived([
		...songPresets.map((preset) => ({
			id: preset.id,
			name: preset.name,
			detail: preset.detail,
			bars: shown.map((key) => ({ level: preset.levels[key] })),
			on: preset.id === matching?.id
		})),
		...(current && !matching
			? [{ id: 'custom', name: m.mix_preset_custom_name(), detail: m.mix_preset_not_saved(), bars: shown.map((key) => ({ level: current[key] })), on: true }]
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

	// ---- Key and tempo.
	function keyDetail(key: number): string {
		if (key === 0) return m.mix_key_original();
		return key > 0 ? m.mix_key_up_steps({ count: key }) : m.mix_key_down_steps({ count: -key });
	}

	function tempoDetail(rate: number): string {
		if (rate === 1) return m.mix_tempo_original();
		const percent = formatPercent(Math.abs(rate - 1));
		return rate > 1 ? m.mix_tempo_faster({ percent }) : m.mix_tempo_slower({ percent });
	}
</script>

<section class="card mix" aria-labelledby="mix-title">
	<CardTitle id="mix-title">{m.admin_mix_title()}</CardTitle>
	{#if live && ranked(live.party) && (live.party.noGuide || live.party.sameSpeed)}
		<p class="hint"><Info size={18} aria-hidden="true" />{m.party_mix_locked()}</p>
	{/if}
	{#if live}
		<Fold title={m.mix_song_presets()} summary={songSummary} remember="song-presets" look="eyebrow">
			<PresetTiles label={m.mix_song_presets()} {tiles} onpick={pickSong} saveLabel={m.mix_save_preset()} onsave={() => (saving = true)} />
		</Fold>

		<div class="desk">
			<div class="group song" role="group" aria-labelledby="mix-song">
				<SectionTitle id="mix-song" icon={AudioLines}>{m.mix_song()}</SectionTitle>
				<div class="strips" style:--count={shown.length}>
					{#each shown as key, index (key)}
						<span class="name" style:grid-column={index + 2}><span class="long">{CHANNELS[key]()}</span><span class="short">{SHORT[key]()}</span></span>
					{/each}
					<div class="scale"><FaderScale top="0" height={FADER_HEIGHT} /></div>
					{#each shown as key, index (key)}
						{@const muted = isMuted(live.mix, key)}
						<div class="fader" style:grid-column={index + 2}>
							<Fader
								label={m.mix_level_of({ channel: CHANNELS[key]() })}
								value={live.mix[key]}
								height={FADER_HEIGHT}
								dim={muted}
								valueText={(value) => formatPercent(value / 100)}
								oninput={(value) => setMix({ [key]: value })}
							>
								{#snippet readout(level)}
									<MuteLevel channel={CHANNELS[key]()} {level} {muted} onclick={() => toggleMute(key)} />
								{/snippet}
							</Fader>
						</div>
					{/each}
				</div>
				<Fold title={m.mix_more_settings()} summary={evenSummary} remember="song-settings" open={false}>
					<EvenVolume {room} {live} />
				</Fold>
			</div>

			<div class="group tempo" role="group" aria-labelledby="mix-key-tempo">
				<SectionTitle id="mix-key-tempo" icon={Gauge}>{m.mix_key_tempo()}</SectionTitle>
				{#if keyTempo && (keyOn || tempoOn)}
					<div class="steppers">
						{#if keyOn}
							<div class="column">
							<span class="name">{m.admin_mix_key()}</span>
							<StepStrip
								label={m.admin_mix_key()}
								value={formatSigned(live.mix.key)}
								detail={keyDetail(live.mix.key)}
								changed={live.mix.key !== 0}
								height={FADER_HEIGHT}
								upLabel={m.admin_key_up()}
								downLabel={m.admin_key_down()}
								resetLabel={m.admin_key_reset()}
								canUp={live.mix.key < keyTempo.keyRange}
								canDown={live.mix.key > -keyTempo.keyRange}
								onup={() => send({ key: stepKey(keyTempo, live.mix.key, 1) })}
								ondown={() => send({ key: stepKey(keyTempo, live.mix.key, -1) })}
								onreset={() => send({ key: 0 })}
							/>
							</div>
						{/if}
						{#if tempoOn}
							<div class="column">
							<span class="name">{m.admin_mix_tempo()}</span>
							<StepStrip
								label={m.admin_mix_tempo()}
								value={m.admin_tempo_value({ rate: formatDecimal(live.mix.tempo, 2) })}
								detail={tempoDetail(live.mix.tempo)}
								changed={live.mix.tempo !== 1}
								height={FADER_HEIGHT}
								upLabel={m.admin_tempo_faster()}
								downLabel={m.admin_tempo_slower()}
								resetLabel={m.admin_tempo_reset()}
								canUp={live.mix.tempo < keyTempo.maxRate}
								canDown={live.mix.tempo > keyTempo.minRate}
								onup={() => send({ tempo: stepRate(keyTempo, live.mix.tempo, 1) })}
								ondown={() => send({ tempo: stepRate(keyTempo, live.mix.tempo, -1) })}
								onreset={() => send({ tempo: 1 })}
							/>
							</div>
						{/if}
					</div>
					{#if keyTempo.keepDrums && keyOn}
						<p class="hint"><Drum size={18} aria-hidden="true" />{m.mix_drums_keep_key()}</p>
					{/if}
					{#if tempoOn && roughTempo(live.mix.tempo)}
						<p class="hint"><Info size={18} aria-hidden="true" />{m.mix_tempo_rough({ rate: m.admin_tempo_value({ rate: formatDecimal(ROUGH_BELOW_RATE, 2) }) })}</p>
					{/if}
				{:else}
					<p class="hint"><Info size={18} aria-hidden="true" />{m.admin_keytempo_off()}</p>
				{/if}
				<Fold title={m.mix_more_settings()} summary={keyTempoSummary} remember="key-tempo-settings" open={false}>
					<KeyTempoSettings {room} {live} />
				</Fold>
			</div>
		</div>

		<MicsSection {room} {live} {setMix} />
	{/if}
</section>

{#if saving && current}
	<MixPresetSheet
		title={m.mix_save_song_title()}
		keeps={shown.map((key) => m.mix_preset_line({ name: CHANNELS[key](), level: formatPercent(current[key] / 100) }))}
		note={m.mix_song_built_in_note()}
		saved={mixPresets.song.map((preset) => ({ name: preset.name, detail: levelsLine(preset.levels) }))}
		onsave={(name) => mixPresets.saveSong({ name, levels: current })}
		ondelete={(name) => mixPresets.deleteSong(name)}
		onclose={() => (saving = false)}
	/>
{/if}

<style>
	.mix {
		display: flex;
		flex-direction: column;
		gap: 1.4rem;
	}
	.desk {
		display: flex;
		flex-wrap: wrap;
		gap: 1.4rem 1.5rem;
	}
	.group {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
	}
	.song {
		flex: 4 1 30rem;
		container-type: inline-size;
	}
	.tempo {
		flex: 2 1 12rem;
	}
	/* Seven faders need about 26rem. Narrower, they lose the scale and get slimmer so all of them fit on a
	   phone (approved "Sound with the mixer" mockup, 2026-12-04); only when even that is too wide do
	   they scroll sideways (song parts mockup, 2026-12-04), which leaves room for longer names. */
	.strips {
		display: grid;
		grid-template-columns: 2.25rem repeat(var(--count), minmax(3.75rem, 1fr));
		gap: 0.75rem;
		align-items: start;
		overflow-x: auto;
		padding-bottom: 0.25rem;
	}
	@container (max-width: 26rem) {
		.strips {
			grid-template-columns: 0 repeat(var(--count), minmax(2.45rem, 1fr));
			gap: 0.75rem 0.3rem;
			--fader-width: 2.45rem;
		}
		.scale {
			display: none;
		}
		.strips .name {
			font-size: 0.7rem;
		}
		.strips .long {
			display: none;
		}
		.strips .short {
			display: inline;
		}
		.strips :global(.level) {
			font-size: 0.85rem;
		}
	}
	.steppers {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: minmax(0, 1fr);
		gap: 0.75rem;
	}
	.column {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		min-width: 0;
	}
	.name {
		grid-row: 1;
		min-height: 2.5rem;
		display: flex;
		justify-content: center;
		align-items: center;
		text-align: center;
		line-height: 1.2;
		font-weight: 700;
		min-width: 0;
		/* Names wrap only between words, never inside one. */
		overflow-wrap: normal;
		hyphens: manual;
	}
	.short {
		display: none;
	}
	.scale {
		grid-row: 2;
		grid-column: 1 / -1;
		position: relative;
		align-self: stretch;
		pointer-events: none;
	}
	.fader {
		grid-row: 2;
		min-width: 0;
		display: flex;
		justify-content: center;
	}
	.hint {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
