<script lang="ts">
	// Admin's Mix card (approved Admin mockup, 2026-12-03): a fader for each stem, both mics and the
	// key. Trevor wants full control of all four stems, the vocals included.
	import type { MixSettings, RoomState } from '#lib/core/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const MIX: { key: keyof MixSettings; label: () => string; min: number; max: number }[] = [
		{ key: 'vocals', label: m.admin_mix_vocals, min: 0, max: 100 },
		{ key: 'drums', label: m.admin_mix_drums, min: 0, max: 100 },
		{ key: 'bass', label: m.admin_mix_bass, min: 0, max: 100 },
		{ key: 'other', label: m.admin_mix_other, min: 0, max: 100 },
		{ key: 'mic1', label: m.admin_mix_mic1, min: 0, max: 100 },
		{ key: 'mic2', label: m.admin_mix_mic2, min: 0, max: 100 },
		{ key: 'key', label: m.admin_mix_key, min: -6, max: 6 }
	];

	function mixLabel(name: keyof MixSettings, value: number): string {
		if (name === 'key') return value > 0 ? `+${value}` : String(value);
		return value === 0 ? m.admin_mix_off() : formatPercent(value / 100);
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
	<h2 id="mix-title">{m.admin_mix_title()}</h2>
	<p class="note">{m.admin_mix_note()}</p>
	{#if live}
		{#each MIX as item (item.key)}
			<label>
				<span>{item.label()}</span>
				<input
					type="range"
					min={item.min}
					max={item.max}
					value={live.mix[item.key]}
					oninput={(event) => setMix(item.key, Number(event.currentTarget.value))}
				/>
				<span class="val">{mixLabel(item.key, live.mix[item.key])}</span>
			</label>
		{/each}
	{/if}
</section>

<style>
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.mix {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.mix label {
		display: grid;
		grid-template-columns: 7rem minmax(0, 1fr) 3rem;
		align-items: center;
		gap: 0.75rem;
		min-height: var(--tap);
	}
	.mix input {
		accent-color: var(--accent);
		width: 100%;
	}
	.val {
		color: var(--muted);
		text-align: right;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}
</style>
