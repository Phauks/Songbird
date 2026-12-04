<script lang="ts">
	// One wired mic in the Mix card (approved mixer mockup, 2026-12-04): its own presets (picking
	// one changes only this mic), Level, Reverb and Echo faders, and More settings that fold away.
	// A saved preset keeps this mic's level and every effect setting.
	import type { Mic, MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import {
		COMPRESSION,
		ECHO_SPEEDS,
		PRESETS,
		PRESET_FX,
		SPACES,
		fineTuneChange,
		fxFor,
		micVolume,
		presetChange,
		type MicFx
	} from '#lib/core/sound/mic-fx.ts';
	import { isMuted, matchesMicPreset, micSound, muteChange, type SavedMicPreset } from '#lib/core/sound/mixer.ts';
	import { mixPresets } from '#lib/client/mix-presets.svelte.ts';
	import { micName } from '#lib/ui/mics.ts';
	import { PRESET_LABELS } from '#lib/client/words.ts';
	import Fold from '#lib/ui/kit/Fold.svelte';
	import PresetTiles from '#lib/ui/kit/PresetTiles.svelte';
	import Fader from '#lib/ui/kit/Fader.svelte';
	import FaderScale from '#lib/ui/kit/FaderScale.svelte';
	import MuteLevel from '#lib/ui/kit/MuteLevel.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import MixPresetSheet from '#lib/ui/MixPresetSheet.svelte';
	import Copy from '@lucide/svelte/icons/copy';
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

	const SPACE_LABELS: Record<MicFx['space'], () => string> = {
		room: m.mix_space_room,
		hall: m.mix_space_hall,
		stadium: m.mix_space_stadium
	};
	const SPEED_LABELS: Record<MicFx['echoSpeed'], () => string> = {
		quick: m.monitor_speed_quick,
		medium: m.monitor_speed_medium,
		slow: m.monitor_speed_slow
	};
	const COMPRESSION_LABELS: Record<MicFx['compressor'], () => string> = {
		off: m.monitor_compression_off,
		light: m.monitor_compression_light,
		strong: m.monitor_compression_strong
	};

	const settings = $derived(live.sound.mics);
	const fx = $derived(fxFor(settings, mic.id));
	const level = $derived(micVolume(mic, live.mix, settings));
	const muted = $derived(isMuted(live.mix, mic.id));
	const name = $derived(micName(mic));
	const wired = $derived(live.mics.filter((item) => item.kind === 'wired'));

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

	function copyToAll() {
		const { volume: _volume, ...rest } = fx;
		room?.send({
			type: 'sound',
			sound: { mics: { fx: Object.fromEntries(wired.filter((item) => item.id !== mic.id).map((item) => [item.id, rest])) } }
		});
	}

	// ---- Presets for this mic: the five built-in effects, then the host's own.
	let saving = $state(false);

	const saved = $derived(mixPresets.mic);
	const presetTiles = $derived([
		...PRESETS.map((preset) => ({
			id: `built:${preset}`,
			name: PRESET_LABELS[preset](),
			detail: m.mix_preset_built_in(),
			bars: [{ level: PRESET_FX[preset].reverb }, { level: PRESET_FX[preset].echo }],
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

	const settingsSummary = $derived(m.mix_settings_summary({ space: SPACE_LABELS[fx.space](), speed: SPEED_LABELS[fx.echoSpeed]() }));
</script>

<div class="mic" role="group" aria-labelledby="mic-{mic.id}">
	<strong class="title" id="mic-{mic.id}" dir="auto">{name}{#if mic.singer}{' '}{m.monitor_singer({ singer: mic.singer })}{/if}</strong>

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

	<div class="more">
		<Fold title={m.mix_more_settings()} summary={settingsSummary} remember="mic-settings-{mic.id}" open={false}>
			<div class="settings">
				<Choices
					title={m.mix_reverb_size()}
					look="segments"
					value={fx.space}
					items={SPACES.map((space) => ({ value: space, label: SPACE_LABELS[space]() }))}
					onpick={(space) => change(fineTuneChange(fx, { space }))}
				/>
				<Choices
					title={m.monitor_echo_speed()}
					look="segments"
					value={fx.echoSpeed}
					items={ECHO_SPEEDS.map((speed) => ({ value: speed, label: SPEED_LABELS[speed]() }))}
					onpick={(echoSpeed) => change(fineTuneChange(fx, { echoSpeed }))}
				/>
				<Choices
					title={m.monitor_evening_out()}
					look="segments"
					value={fx.compressor}
					items={COMPRESSION.map((item) => ({ value: item, label: COMPRESSION_LABELS[item]() }))}
					onpick={(compressor) => change({ compressor })}
				/>
				<div>
					<SwitchRow title={m.monitor_cut_rumble()} note={m.monitor_cut_rumble_note()} checked={fx.lowCut} onclick={() => change({ lowCut: !fx.lowCut })} />
					<SwitchRow title={m.monitor_clearer()} note={m.monitor_clearer_note()} checked={fx.presence} onclick={() => change({ presence: !fx.presence })} />
				</div>
				{#if wired.length > 1}
					<button class="btn ghost copy" onclick={copyToAll}><Copy size={18} aria-hidden="true" />{m.monitor_copy_all()}</button>
				{/if}
			</div>
		</Fold>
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
	.title {
		font-size: 1.05rem;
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
	.more {
		padding-top: 0.25rem;
		border-top: 1px solid var(--border);
	}
	.settings {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.copy {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
</style>
