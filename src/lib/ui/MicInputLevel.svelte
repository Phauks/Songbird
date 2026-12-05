<script lang="ts">
	// One wired mic's Input level, in Settings under Mics > Each mic (approved "New sound controls"
	// mockup, Trevor 2026-12-05, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro#page-soundcontrols):
	// a meter of the sound now, the slider, and Set level, which listens to a few lines of singing and
	// picks a safe level. A warning shows when the sound is already too loud before it reaches Songbird,
	// because then only the gain knob on the mic or audio interface can fix it.
	import type { Mic } from '#lib/core/room/queue.ts';
	import { INPUT_DB, SET_LEVEL, meterShare } from '#lib/core/sound/mic-fx.ts';
	import { sharedSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { formatSigned } from '#lib/client/language.svelte.ts';
	import { micName } from '#lib/ui/mics.ts';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { mic, input, onchange }: { mic: Mic; input: number; onchange: (input: number) => void } = $props();

	const speakers = $derived(sharedSpeakers.current);
	const here = $derived(!!speakers?.here);
	const name = $derived(micName(mic));
	/** The slider's place while it is dragged, before the change is sent. */
	let dragging = $state<number | null>(null);
	const shown = $derived(dragging ?? input);
	const meter = $derived(speakers?.meters[mic.id]);
	const share = $derived(meter ? meterShare(meter.levelDb) : 0);
	const clipping = $derived(!!speakers?.clipping(mic.id));
	const listening = $derived(speakers?.listening?.id === mic.id);
	const tooQuiet = $derived(speakers?.tooQuiet === mic.id);
	const tooLoud = $derived(!!speakers?.tooLoudBefore(mic.id));

	/** Set level's progress, 0 to 1, from a clock that runs only while it listens. */
	let now = $state(Date.now());
	$effect(() => {
		if (!listening) return;
		const timer = setInterval(() => (now = Date.now()), 200);
		return () => clearInterval(timer);
	});
	const progress = $derived(listening && speakers?.listening ? Math.min(1, (now - speakers.listening.started) / (SET_LEVEL.seconds * 1000)) : 0);
</script>

<SettingRow title={m.monitor_input_level()} note={here ? m.monitor_set_level_note() : m.monitor_set_level_off()} wide>
	{#snippet children(id)}
		<div class="input">
			{#if here}
				<div class="meter" aria-hidden="true"><div class="fill" class:clipping style:--share={share}></div></div>
			{/if}
			<div class="line">
				<input
					type="range"
					aria-labelledby={id}
					aria-valuetext={m.monitor_input_db({ db: formatSigned(shown) })}
					min={INPUT_DB.min}
					max={INPUT_DB.max}
					step="1"
					value={shown}
					disabled={listening}
					oninput={(event) => (dragging = Number(event.currentTarget.value))}
					onchange={(event) => {
						dragging = null;
						onchange(Number(event.currentTarget.value));
					}}
				/>
				<output class="value">{m.monitor_input_db({ db: formatSigned(shown) })}</output>
				{#if listening}
					<button class="btn ghost" onclick={() => speakers?.cancelSetLevel()}>{m.common_cancel()}</button>
				{:else}
					<button class="btn" disabled={!here} onclick={() => speakers?.setLevel(mic.id)}>{m.monitor_set_level()}</button>
				{/if}
			</div>
			{#if listening}
				<p class="note" role="status">{m.monitor_listening({ mic: name })}</p>
				<div class="progress" aria-hidden="true"><div class="done" style:--share={progress * 100}></div></div>
			{:else if tooQuiet}
				<p class="note" role="status">{m.monitor_too_quiet({ mic: name })}</p>
			{/if}
			{#if tooLoud}
				<p class="note bad" role="alert">{m.monitor_too_loud_before({ mic: name })}</p>
			{/if}
		</div>
	{/snippet}
</SettingRow>

<style>
	.input {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-width: 0;
	}
	.meter,
	.progress {
		height: 0.4rem;
		border-radius: var(--radius-pill);
		background: var(--surface-3);
		overflow: hidden;
	}
	.fill,
	.done {
		height: 100%;
		width: calc(1% * var(--share));
		border-radius: inherit;
	}
	.fill {
		background: var(--good);
	}
	.fill.clipping {
		background: var(--danger);
	}
	.done {
		background: var(--accent);
	}
	.line {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		flex-wrap: wrap;
	}
	input {
		flex: 1 1 10rem;
		min-width: 0;
		min-height: var(--tap);
	}
	.value {
		min-width: 4rem;
		text-align: end;
		font-variant-numeric: tabular-nums;
		color: var(--text-soft);
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
		line-height: 1.35;
	}
	.bad {
		padding: 0.5rem 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--bad-border);
		background: var(--bad-bg);
		color: var(--bad-text);
	}
</style>
