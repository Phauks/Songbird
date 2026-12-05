<script lang="ts">
	// Mic setup, folded under the mic cards of the Mix card (approved "Sound with the mixer" mockup,
	// 2026-12-04, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro): this device's mic inputs and
	// delay check, then where the mics come out of the speakers, the feedback guard and the delay
	// test, then a note for each guest device mic (scored only, never heard).
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import LaptopMics from '#lib/ui/LaptopMics.svelte';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { MicSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { micTitle } from '#lib/ui/mics.ts';
	import { monitorDelayText } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		speakers,
		output = $bindable(null)
	}: {
		room: RoomConnection | null;
		live: RoomState;
		speakers: MicSpeakers;
		/** The output list, so a warning can move focus to it. */
		output?: HTMLSelectElement | null;
	} = $props();

	const settings = $derived(speakers.settings);
	const phones = $derived(live.mics.filter((mic) => mic.kind === 'phone'));
</script>

<div class="setup">
	{#if room}<LaptopMics {room} mics={live.mics} />{/if}

	<div class="speakers">
		<p class="note">{m.monitor_note()}</p>
		{#if settings.on && speakers.monitor}
			<label class="choice">
				<span class="label">{m.monitor_output()}</span>
				<select bind:this={output} value={settings.output ?? ''} onchange={(event) => speakers.change({ output: event.currentTarget.value || null })}>
					<option value="">{m.monitor_same_as_music()}</option>
					{#each speakers.outputs as name (name)}
						<option value={name}>{name}</option>
					{/each}
					{#if settings.output && !speakers.outputs.includes(settings.output)}
						<option value={settings.output}>{m.monitor_output_missing({ name: settings.output })}</option>
					{/if}
				</select>
			</label>

			<SwitchRow
				title={m.monitor_howl_guard()}
				note={m.monitor_howl_guard_note()}
				checked={settings.howlGuard}
				onclick={() => speakers.change({ howlGuard: !settings.howlGuard })}
			/>

			<div class="row">
				<span class="text">{monitorDelayText(speakers.delay)}</span>
				<button class="button" disabled={speakers.testing} onclick={() => speakers.testDelay()}>
					{speakers.testing ? m.monitor_testing() : m.monitor_test_delay()}
				</button>
			</div>
		{/if}

		{#each phones as mic (mic.id)}
			<div class="mic">
				<div class="mic-head">
					<Smartphone size={18} aria-hidden="true" />
					<strong>{micTitle(mic)}</strong>
					{#if mic.singer}<span dir="auto">{m.monitor_singer({ singer: mic.singer })}</span>{/if}
				</div>
				<p class="note">{m.monitor_phone_note()}</p>
			</div>
		{/each}
	</div>
</div>

<style>
	.setup,
	.speakers {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.speakers {
		padding-block-start: 0.9rem;
		border-block-start: 1px solid var(--border);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.text {
		flex: 1;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: var(--tap);
		padding: 0 1rem;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--surface-2);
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
	.mic-head {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		flex-wrap: wrap;
	}
	.mic {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		padding: 0.75rem 0.9rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--surface-2);
	}
</style>
