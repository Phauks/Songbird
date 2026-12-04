<script lang="ts">
	// Admin's "Key and tempo" card, from the approved key and tempo controls mockup (Trevor,
	// 2026-12-03, https://claude.ai/artifact/E6Ekvj947F7R8HuZRKSZW1, board B). Every step can be
	// switched off (Trevor, 2026-12-03); with the top switch off the stage plays the stems as they
	// are, with no stretcher loaded (key-tempo.ts transportKind).
	import Music2 from '@lucide/svelte/icons/music-2';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/queue.ts';
	import { rangeChoices, type KeyTempoEngine, type KeyTempoSettings } from '#lib/core/key-tempo.ts';
	import { formatDecimal } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const settings = $derived(live.keyTempo);
	const choices = rangeChoices();

	type Flag = 'key' | 'tempo' | 'keepDrums' | 'formant' | 'limiter';
	const FLAGS: { flag: Flag; title: () => string; note?: () => string }[] = [
		{ flag: 'key', title: m.keytempo_key },
		{ flag: 'tempo', title: m.keytempo_tempo },
		{ flag: 'keepDrums', title: m.keytempo_drums, note: m.keytempo_drums_note },
		{ flag: 'formant', title: m.keytempo_formant, note: m.keytempo_formant_note },
		{ flag: 'limiter', title: m.keytempo_limiter, note: m.keytempo_limiter_note }
	];
	// 'rendered' (the Rust processor shifts the stems before the song) is not built yet.
	const ENGINES: { value: KeyTempoEngine; label: () => string; ready: boolean }[] = [
		{ value: 'live', label: m.keytempo_engine_live, ready: true },
		{ value: 'live-light', label: m.keytempo_engine_light, ready: true },
		{ value: 'rendered', label: m.keytempo_engine_rendered, ready: false }
	];

	function set(change: Partial<KeyTempoSettings>) {
		room?.send({ type: 'keyTempo', keyTempo: change });
	}
	const rate = (value: number) => m.admin_tempo_value({ rate: formatDecimal(value, 2) });
</script>

<section class="card keytempo" aria-labelledby="keytempo-title">
	<h2 id="keytempo-title"><Music2 size={22} aria-hidden="true" /> {m.keytempo_title()}</h2>

	<div class="row">
		<div class="text">
			<strong id="keytempo-enabled">{m.keytempo_enabled()}</strong>
			<span class="note">{m.keytempo_enabled_note()}</span>
		</div>
		<button
			class="switch"
			role="switch"
			aria-checked={settings.enabled}
			aria-labelledby="keytempo-enabled"
			onclick={() => set({ enabled: !settings.enabled })}
		>
			<span></span>
		</button>
	</div>

	<div class="sub" class:dim={!settings.enabled} inert={!settings.enabled}>
		{#each FLAGS as item (item.flag)}
			<div class="row">
				<div class="text">
					<strong id="keytempo-{item.flag}">{item.title()}</strong>
					{#if item.note}<span class="note">{item.note()}</span>{/if}
				</div>
				<button
					class="switch"
					role="switch"
					aria-checked={settings[item.flag]}
					aria-labelledby="keytempo-{item.flag}"
					onclick={() => set({ [item.flag]: !settings[item.flag] })}
				>
					<span></span>
				</button>
			</div>
		{/each}

		<div class="choice">
			<span class="label" id="keytempo-engine">{m.keytempo_engine()}</span>
			<div class="options" role="group" aria-labelledby="keytempo-engine">
				{#each ENGINES as option (option.value)}
					<button
						class="option"
						class:selected={settings.engine === option.value}
						aria-pressed={settings.engine === option.value}
						disabled={!option.ready}
						onclick={() => set({ engine: option.value })}
					>
						<strong>{option.label()}</strong>
						{#if !option.ready}<span>{m.keytempo_engine_later()}</span>{/if}
					</button>
				{/each}
			</div>
			<span class="note">{m.keytempo_engine_note()}</span>
		</div>

		<div class="choice">
			<span class="label">{m.keytempo_ranges()}</span>
			<label class="field">
				<span>{m.keytempo_key_range()}</span>
				<select value={settings.keyRange} onchange={(event) => set({ keyRange: Number(event.currentTarget.value) })}>
					{#each choices.keyRange as value (value)}
						<option {value}>{m.keytempo_semitones({ count: value })}</option>
					{/each}
				</select>
			</label>
			<div class="pair">
				<label class="field">
					<span>{m.keytempo_slowest()}</span>
					<select value={settings.minRate} onchange={(event) => set({ minRate: Number(event.currentTarget.value) })}>
						{#each choices.minRate as value (value)}
							<option {value}>{rate(value)}</option>
						{/each}
					</select>
				</label>
				<label class="field">
					<span>{m.keytempo_fastest()}</span>
					<select value={settings.maxRate} onchange={(event) => set({ maxRate: Number(event.currentTarget.value) })}>
						{#each choices.maxRate as value (value)}
							<option {value}>{rate(value)}</option>
						{/each}
					</select>
				</label>
			</div>
		</div>
	</div>
</section>

<style>
	.keytempo,
	.sub {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.sub {
		padding-inline-start: 0.75rem;
		border-inline-start: 2px solid var(--border);
	}
	.sub.dim {
		opacity: 0.45;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.switch {
		flex: none;
		position: relative;
		width: 56px;
		height: 32px;
		min-height: var(--tap);
		border: none;
		background: transparent;
		padding: 0;
	}
	.switch::before {
		content: '';
		position: absolute;
		inset: 6px 0;
		border-radius: 16px;
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
	}
	.switch span {
		position: absolute;
		top: 50%;
		inset-inline-start: 4px;
		width: 24px;
		height: 24px;
		margin-top: -12px;
		border-radius: 50%;
		background: var(--faint);
		transition: inset-inline-start 0.15s;
	}
	.switch[aria-checked='true']::before {
		background: var(--accent);
		border-color: var(--accent);
	}
	.switch[aria-checked='true'] span {
		inset-inline-start: 28px;
		background: var(--accent-ink);
	}
	.choice {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.label {
		font-weight: 700;
		color: var(--text-soft);
		font-size: 0.9rem;
	}
	.options {
		display: grid;
		gap: 0.4rem;
		grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
	}
	.option {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.1rem;
		min-height: var(--tap);
		padding: 0.4rem 0.6rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--surface-2);
	}
	.option span {
		font-size: 0.8rem;
		color: var(--muted);
	}
	.option.selected {
		border: 2px solid var(--accent);
		background: var(--accent-soft);
	}
	.option:disabled {
		opacity: 0.55;
	}
	.pair {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
		gap: 0.6rem;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.field span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	select {
		min-height: var(--tap);
		border-radius: var(--radius);
		background: var(--surface-2);
		border: 1px solid var(--border);
		color: inherit;
		padding: 0 0.6rem;
	}
</style>
