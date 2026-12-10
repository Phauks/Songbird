<script lang="ts">
	// One wired mic in the Mix card (approved mixer mockup, 2026-12-04): its own presets (picking
	// one changes only this mic) and its Level, Reverb and Echo faders. Its other sound settings are
	// in Mics and speakers, under Mic setup (MicTone.svelte; approved "One place for settings" mockup, 2026-12-05).
	// A saved preset keeps this mic's level and every effect setting. While the mics play here, a green
	// meter beside Level shows the sound now and a clip light lights for 3 seconds when it goes too loud;
	// selecting the light opens this mic's settings (approved "New sound controls" mockup, 2026-12-05,
	// https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro#page-soundcontrols).
	import type { Mic, MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import { PRESETS, PRESET_FX, fineTuneChange, fxFor, meterShare, micVolume, presetChange, type MicFx } from '#lib/core/sound/mic-fx.ts';
	import { micPick, sharedSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { isMuted, matchesMicPreset, micSound, muteChange, type SavedMicPreset } from '#lib/core/sound/mixer.ts';
	import { mixPresets } from '#lib/client/mix-presets.svelte.ts';
	import { COMPRESSION_LABELS, SPACE_LABELS, SPEED_LABELS, micName } from '#lib/ui/mics.ts';
	import { PRESET_LABELS } from '#lib/client/words.ts';
	import Fold from '#lib/ui/kit/Fold.svelte';
	import PresetTiles from '#lib/ui/kit/PresetTiles.svelte';
	import Fader from '#lib/ui/kit/Fader.svelte';
	import FaderScale from '#lib/ui/kit/FaderScale.svelte';
	import MuteLevel from '#lib/ui/kit/MuteLevel.svelte';
	import MixPresetSheet from '#lib/ui/MixPresetSheet.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		mic,
		setMix
	}: {
		room: RoomConnection | null;
		live: RoomState;
		mic: Mic;
		/** Sends a mix change after a short pause, shared with the song faders. */
		setMix: (change: Partial<MixSettings>) => void;
	} = $props();

	const FADER_HEIGHT = '12rem';

	const settings = $derived(live.sound.mics);
	const fx = $derived(fxFor(settings, mic.id));
	const level = $derived(micVolume(mic, live.mix, settings));
	const muted = $derived(isMuted(live.mix, mic.id));
	const name = $derived(micName(mic));
	const speakers = $derived(sharedSpeakers.current?.here ? sharedSpeakers.current : null);
	const meterNow = $derived(speakers ? meterShare(speakers.meters[mic.id]?.levelDb ?? -Infinity) : null);
	const clipping = $derived(!!speakers && (speakers.clipping(mic.id) || speakers.tooLoudBefore(mic.id)));

	function openSettings() {
		micPick.id = mic.id;
		void hostPlace.reveal('computerMics');
	}

	function change(partial: Partial<MicFx>) {
		room?.send({ type: 'sound', sound: { mics: { fx: { [mic.id]: partial } } } });
	}

	let fxTimer: ReturnType<typeof setTimeout> | undefined;
	let pendingFx: Partial<MicFx> = {};
	/** Like change, after a short pause, for faders that fire many times a second. */
	function changeSoon(partial: Partial<MicFx>) {
		pendingFx = { ...pendingFx, ...partial };
		clearTimeout(fxTimer);
		fxTimer = setTimeout(() => {
			change(pendingFx);
			pendingFx = {};
		}, 120);
	}
	$effect(() => () => clearTimeout(fxTimer));

	function setLevel(volume: number, soon = true) {
		if (mic.id === 'mic1' || mic.id === 'mic2') {
			if (soon) setMix({ [mic.id]: volume });
			else room?.send({ type: 'mix', mix: { [mic.id]: volume } });
		} else if (soon) changeSoon({ volume });
		else change({ volume });
	}

	function fineTune(partial: Partial<MicFx>) {
		changeSoon(fineTuneChange({ ...fx, ...pendingFx }, partial));
	}

	// ---- Presets for this mic: the five built-in effects, then the host's own.
	let saving = $state(false);

	const saved = $derived(mixPresets.mic);
	const presetTiles = $derived([
		...PRESETS.map((preset) => ({
			id: `built:${preset}`,
			name: PRESET_LABELS[preset](),
			detail: m.mix_preset_built_in(),
			// Three bars like the three faders (Trevor, 2026-12-05: "mic presets don't show three bars"). A
			// built-in preset keeps the mic's level, so its first bar is the level now.
			bars: [{ level }, { level: PRESET_FX[preset].reverb, gap: true }, { level: PRESET_FX[preset].echo }],
			on: fx.preset === preset
		})),
		...saved.map((preset) => ({
			id: `saved:${preset.name}`,
			name: preset.name,
			detail: m.mix_preset_saved_level(),
			bars: [{ level: preset.level }, { level: preset.fx.reverb, gap: true }, { level: preset.fx.echo }],
			on: matchesMicPreset(preset, fx, level)
		}))
	]);
	const matching = $derived(presetTiles.find((tile) => tile.on));
	// A sound that matches no preset is "Custom" (Trevor, 2026-12-04), shown as a tile of its own.
	const tiles = $derived(
		matching
			? presetTiles
			: [
					...presetTiles,
					{
						id: 'custom',
						name: m.mix_preset_custom_name(),
						detail: m.mix_preset_not_saved(),
						bars: [{ level }, { level: fx.reverb, gap: true }, { level: fx.echo }],
						on: true
					}
				]
	);
	const summary = $derived(matching ? matching.name : m.mix_preset_custom_name());

	function pick(id: string) {
		const builtIn = PRESETS.find((preset) => id === `built:${preset}`);
		if (builtIn) return change(presetChange(builtIn));
		const preset = saved.find((item) => id === `saved:${item.name}`);
		if (!preset) return;
		change(fineTuneChange(fx, preset.fx));
		setLevel(preset.level, false);
	}

	function presetDetail(preset: SavedMicPreset): string {
		const match = PRESETS.find((item) => (Object.keys(PRESET_FX[item]) as (keyof (typeof PRESET_FX)[typeof item])[]).every((key) => PRESET_FX[item][key] === preset.fx[key]));
		return m.mix_preset_mic_sound({ level: formatPercent(preset.level / 100), preset: match ? PRESET_LABELS[match]() : m.mix_preset_custom() });
	}
</script>

<div class="mic" role="group" aria-labelledby="mic-{mic.id}">
	<div class="head">
		<strong class="title" id="mic-{mic.id}" dir="auto"><span class="dot" aria-hidden="true"></span>{name}{#if mic.singer}{' '}{m.monitor_singer({ singer: mic.singer })}{/if}</strong>
		{#if speakers}
			<button
				class="clip"
				class:lit={clipping}
				aria-label={clipping ? m.monitor_clip_label({ mic: name }) : m.monitor_clip_off({ mic: name })}
				title={clipping ? m.monitor_clip_label({ mic: name }) : m.monitor_clip_off({ mic: name })}
				onclick={openSettings}
			>
				<span class="light" aria-hidden="true"></span>
			</button>
		{/if}
	</div>

	<Fold title={m.mix_mic_presets()} {summary} remember="mic-presets-{mic.id}">
		<PresetTiles label={m.mix_mic_presets()} {tiles} onpick={pick} saveLabel={m.mix_save_preset()} onsave={() => (saving = true)} min="6rem" />
	</Fold>

	<div class="faders">
		<span class="name" style:grid-column="2">{m.mix_level()}</span>
		<span class="name" style:grid-column="3">{m.monitor_reverb()}</span>
		<span class="name" style:grid-column="4">{m.monitor_echo()}</span>
		<div class="scale"><FaderScale top="0" height={FADER_HEIGHT} surface="var(--surface-2)" /></div>
		<div class="fader" style:grid-column="2">
			<Fader
				label={m.mix_level_of({ channel: name })}
				value={level}
				height={FADER_HEIGHT}
				dim={muted}
				meter={meterNow}
				valueText={(value) => formatPercent(value / 100)}
				oninput={(value) => setLevel(value)}
			>
				{#snippet readout(shown)}
					<MuteLevel channel={name} level={shown} {muted} onclick={() => room?.send({ type: 'mix', mix: muteChange(live.mix, mic.id) })} />
				{/snippet}
			</Fader>
		</div>
		<div class="fader" style:grid-column="3">
			<Fader label={m.monitor_reverb()} value={fx.reverb} height={FADER_HEIGHT} oninput={(reverb) => fineTune({ reverb })}>
				{#snippet readout(shown)}<output class="readout">{shown}</output>{/snippet}
			</Fader>
		</div>
		<div class="fader" style:grid-column="4">
			<Fader label={m.monitor_echo()} value={fx.echo} height={FADER_HEIGHT} oninput={(echo) => fineTune({ echo })}>
				{#snippet readout(shown)}<output class="readout">{shown}</output>{/snippet}
			</Fader>
		</div>
	</div>
</div>

{#if saving}
	<MixPresetSheet
		title={m.mix_save_mic_title({ mic: name })}
		keeps={[
			m.mix_preset_line({ name: m.mix_level(), level: formatPercent(level / 100) }),
			m.mix_preset_line({ name: m.monitor_reverb(), level: String(fx.reverb) }),
			m.mix_preset_line({ name: m.monitor_echo(), level: String(fx.echo) }),
			m.mix_preset_line({ name: m.mix_reverb_size(), level: SPACE_LABELS[fx.space]() }),
			m.mix_preset_line({ name: m.monitor_echo_speed(), level: SPEED_LABELS[fx.echoSpeed]() }),
			m.mix_preset_line({ name: m.monitor_evening_out(), level: COMPRESSION_LABELS[fx.compressor]() })
		]}
		note={m.mix_mic_built_in_note()}
		saved={saved.map((preset) => ({ name: preset.name, detail: presetDetail(preset) }))}
		onsave={(presetName) => mixPresets.saveMic({ name: presetName, level, fx: micSound(fx) })}
		ondelete={(presetName) => mixPresets.deleteMic(presetName)}
		onclose={() => (saving = false)}
	/>
{/if}

<style>
	.mic {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		padding: 1rem;
		border-radius: var(--radius-card);
		border: 1px solid var(--border);
		background: var(--surface-2);
		min-width: 0;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		min-height: var(--tap);
	}
	.title {
		font-size: 1.05rem;
	}
	.clip {
		flex: none;
		width: var(--tap);
		height: var(--tap);
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		border-radius: var(--radius-pill);
		background: none;
		cursor: pointer;
	}
	.light {
		width: 0.9rem;
		height: 0.9rem;
		border-radius: var(--radius-pill);
		border: 2px solid var(--border-strong);
		background: var(--surface-3);
	}
	.lit .light {
		border-color: var(--danger);
		background: var(--danger);
	}
	.faders {
		display: grid;
		grid-template-columns: 2.1rem repeat(3, minmax(0, 1fr));
		gap: 0.6rem 0.5rem;
		align-items: start;
	}
	.name {
		grid-row: 1;
		text-align: center;
		font-weight: 700;
		font-size: var(--text-note);
		color: var(--text-soft);
		min-width: 0;
		overflow-wrap: anywhere;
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
	.readout {
		min-height: var(--tap);
		display: flex;
		align-items: center;
		justify-content: center;
		font-family: var(--font-display);
		font-size: 1.3rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--text-soft);
	}
	/* The mics' color in the output wave (OutputWave.svelte). */
	.dot {
		display: inline-block;
		width: 0.5rem;
		height: 0.5rem;
		margin-inline-end: 0.4rem;
		border-radius: var(--radius-pill);
		background: var(--part-mics);
		vertical-align: 0.1em;
	}
</style>
