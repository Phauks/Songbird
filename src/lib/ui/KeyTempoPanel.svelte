<script lang="ts">
	// Admin's "Key and tempo" card, from the approved key and tempo controls mockup (Trevor,
	// 2026-12-03, https://claude.ai/artifact/E6Ekvj947F7R8HuZRKSZW1, board B). Every step can be
	// switched off (Trevor, 2026-12-03); with the top switch off the stage plays the stems as they
	// are, with no stretcher loaded (key-tempo.ts transportKind).
	import Music2 from '@lucide/svelte/icons/music-2';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { rangeChoices, type KeyTempoEngine, type KeyTempoSettings } from '#lib/core/playback/key-tempo.ts';
	import { formatDecimal } from '#lib/client/language.svelte.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import Field from '#lib/ui/kit/Field.svelte';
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
	// 'rendered' (the Rust processor shifts the stems before the song) is not built yet, so it is
	// not offered; the note says it is coming.
	const ENGINES = $derived<{ value: KeyTempoEngine; label: string }[]>([
		{ value: 'live', label: m.keytempo_engine_live() },
		{ value: 'live-light', label: m.keytempo_engine_light() }
	]);

	function set(change: Partial<KeyTempoSettings>) {
		room?.send({ type: 'keyTempo', keyTempo: change });
	}
	const rate = (value: number) => m.admin_tempo_value({ rate: formatDecimal(value, 2) });
</script>

<section class="card keytempo" aria-labelledby="keytempo-title">
	<CardTitle id="keytempo-title" icon={Music2}>{m.keytempo_title()}</CardTitle>

	<SwitchRow
		title={m.keytempo_enabled()}
		note={m.keytempo_enabled_note()}
		checked={settings.enabled}
		onclick={() => set({ enabled: !settings.enabled })}
	/>

	<div class="sub" class:dim={!settings.enabled} inert={!settings.enabled}>
		{#each FLAGS as item (item.flag)}
			<SwitchRow
				title={item.title()}
				note={item.note?.()}
				checked={settings[item.flag]}
				onclick={() => set({ [item.flag]: !settings[item.flag] })}
			/>
		{/each}

		<Choices title={m.keytempo_engine()} items={ENGINES} value={settings.engine} onpick={(engine) => set({ engine })} />
		<p class="note">{m.keytempo_engine_note()}</p>

		<strong class="ranges">{m.keytempo_ranges()}</strong>
		<Field label={m.keytempo_key_range()}>
			<select value={settings.keyRange} onchange={(event) => set({ keyRange: Number(event.currentTarget.value) })}>
				{#each choices.keyRange as value (value)}
					<option {value}>{m.keytempo_semitones({ count: value })}</option>
				{/each}
			</select>
		</Field>
		<div class="pair">
			<Field label={m.keytempo_slowest()} grow>
				<select value={settings.minRate} onchange={(event) => set({ minRate: Number(event.currentTarget.value) })}>
					{#each choices.minRate as value (value)}
						<option {value}>{rate(value)}</option>
					{/each}
				</select>
			</Field>
			<Field label={m.keytempo_fastest()} grow>
				<select value={settings.maxRate} onchange={(event) => set({ maxRate: Number(event.currentTarget.value) })}>
					{#each choices.maxRate as value (value)}
						<option {value}>{rate(value)}</option>
					{/each}
				</select>
			</Field>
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
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.ranges {
		color: var(--text-soft);
		font-size: var(--text-note);
	}
	.pair {
		display: flex;
		flex-wrap: wrap;
		gap: 0.6rem;
	}
</style>
