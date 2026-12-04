<script lang="ts">
	// Admin's Mix card (approved Admin mockup, 2026-12-03): a fader for each stem and both mics.
	// Trevor wants full control of all four stems, the vocals included. Key and Tempo are steppers
	// (approved key and tempo controls mockup, 2026-12-03, board A): big buttons so a host can nudge
	// them mid-song without overshooting, and Original puts them back.
	import type { MixSettings, RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatDecimal, formatPercent, formatSigned } from '#lib/client/language.svelte.ts';
	import { stepKey, stepRate } from '#lib/core/playback/key-tempo.ts';
	import { ranked } from '#lib/core/party/settings.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Slider from '#lib/ui/kit/Slider.svelte';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Drum from '@lucide/svelte/icons/drum';
	import Info from '@lucide/svelte/icons/info';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const MIX: { key: keyof MixSettings; label: () => string; min: number; max: number }[] = [
		{ key: 'vocals', label: m.admin_mix_vocals, min: 0, max: 100 },
		{ key: 'drums', label: m.admin_mix_drums, min: 0, max: 100 },
		{ key: 'bass', label: m.admin_mix_bass, min: 0, max: 100 },
		{ key: 'other', label: m.admin_mix_other, min: 0, max: 100 },
		{ key: 'mic1', label: m.admin_mix_mic1, min: 0, max: 100 },
		{ key: 'mic2', label: m.admin_mix_mic2, min: 0, max: 100 }
	];

	function mixLabel(value: number): string {
		return value === 0 ? m.admin_mix_off() : formatPercent(value / 100);
	}

	const keyTempo = $derived(live?.keyTempo ?? null);
	const keyOn = $derived(!!keyTempo?.enabled && keyTempo.key);
	const tempoOn = $derived(!!keyTempo?.enabled && keyTempo.tempo);
	function nudge(change: Partial<MixSettings>) {
		room?.send({ type: 'mix', mix: change });
	}

	let mixTimer: ReturnType<typeof setTimeout> | undefined;
	let pendingMix: Partial<MixSettings> = {};
	function setMix(name: keyof MixSettings, value: number) {
		pendingMix = { ...pendingMix, [name]: value };
		clearTimeout(mixTimer);
		// A slider fires many times a second; send the last value after a short pause.
		mixTimer = setTimeout(() => {
			room?.send({ type: 'mix', mix: pendingMix });
			pendingMix = {};
		}, 120);
	}
</script>

<section class="card mix" aria-labelledby="mix-title">
	<CardTitle id="mix-title">{m.admin_mix_title()}</CardTitle>
	<p class="note">{m.admin_mix_note()}</p>
	{#if live && ranked(live.party) && (live.party.noGuide || live.party.sameSpeed)}
		<p class="hint"><Info size={18} aria-hidden="true" />{m.party_mix_locked()}</p>
	{/if}
	{#if live}
		{#each MIX as item (item.key)}
			<Slider
				label={item.label()}
				min={item.min}
				max={item.max}
				value={live.mix[item.key]}
				shown={mixLabel(live.mix[item.key])}
				oninput={(value) => setMix(item.key, value)}
			/>
		{/each}
		<div class="divider"></div>
		{#if keyTempo && (keyOn || tempoOn)}
			{#if keyOn}
				<div class="stepper">
					<span class="name" id="key-name">{m.admin_mix_key()}</span>
					<span class="steps" role="group" aria-labelledby="key-name">
						<button
							class="btn icon"
							aria-label={m.admin_key_down()}
							disabled={live.mix.key <= -keyTempo.keyRange}
							onclick={() => nudge({ key: stepKey(keyTempo, live.mix.key, -1) })}><Minus size={22} aria-hidden="true" /></button
						>
						<output class:changed={live.mix.key !== 0}>{formatSigned(live.mix.key)}</output>
						<button
							class="btn icon"
							aria-label={m.admin_key_up()}
							disabled={live.mix.key >= keyTempo.keyRange}
							onclick={() => nudge({ key: stepKey(keyTempo, live.mix.key, 1) })}><Plus size={22} aria-hidden="true" /></button
						>
					</span>
					<button class="btn ghost reset" aria-label={m.admin_key_reset()} disabled={live.mix.key === 0} onclick={() => nudge({ key: 0 })}
						><RotateCcw size={18} aria-hidden="true" />{m.admin_mix_original()}</button
					>
				</div>
			{/if}
			{#if tempoOn}
				<div class="stepper">
					<span class="name" id="tempo-name">{m.admin_mix_tempo()}</span>
					<span class="steps" role="group" aria-labelledby="tempo-name">
						<button
							class="btn icon"
							aria-label={m.admin_tempo_slower()}
							disabled={live.mix.tempo <= keyTempo.minRate}
							onclick={() => nudge({ tempo: stepRate(keyTempo, live.mix.tempo, -1) })}><Minus size={22} aria-hidden="true" /></button
						>
						<output class:changed={live.mix.tempo !== 1}>{m.admin_tempo_value({ rate: formatDecimal(live.mix.tempo, 2) })}</output>
						<button
							class="btn icon"
							aria-label={m.admin_tempo_faster()}
							disabled={live.mix.tempo >= keyTempo.maxRate}
							onclick={() => nudge({ tempo: stepRate(keyTempo, live.mix.tempo, 1) })}><Plus size={22} aria-hidden="true" /></button
						>
					</span>
					<button class="btn ghost reset" aria-label={m.admin_tempo_reset()} disabled={live.mix.tempo === 1} onclick={() => nudge({ tempo: 1 })}
						><RotateCcw size={18} aria-hidden="true" />{m.admin_mix_original()}</button
					>
				</div>
			{/if}
			<p class="hint">
				{#if keyTempo.keepDrums && keyOn}<Drum size={18} aria-hidden="true" />{m.admin_keytempo_hint_drums()}{:else}{m.admin_keytempo_hint()}{/if}
			</p>
		{:else}
			<p class="hint"><Info size={18} aria-hidden="true" />{m.admin_keytempo_off()}</p>
		{/if}
	{/if}
</section>

<style>
	.mix {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.divider {
		height: 1px;
		background: var(--border);
	}
	.stepper {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		grid-template-areas: 'name reset' 'steps steps';
		align-items: center;
		gap: 0.4rem 0.75rem;
	}
	.name {
		grid-area: name;
	}
	.steps {
		grid-area: steps;
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
	}
	.steps output {
		min-width: 4.2rem;
		text-align: center;
		font-size: 1.2rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}
	.steps output.changed {
		color: var(--pink);
	}
	.reset {
		grid-area: reset;
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
	}
	.stepper button:disabled {
		opacity: 0.4;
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
