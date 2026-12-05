<script lang="ts">
	// Under the Mics heading of the Mix card: the first-time tip before mics play through the
	// speakers, and the warnings while they do (approved Sound controls mockups, 2026-12-03,
	// https://claude.ai/artifact/SHYVtxKNYqwqQyFww1HLx8; placed by the "Sound with the mixer"
	// mockup, 2026-12-04, https://claude.ai/artifact/PnWSyhadNkXF3Eh83ddSro).
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { MicSpeakers } from '#lib/client/mic-speakers.svelte.ts';
	import { micName as wordMic } from '#lib/ui/mics.ts';
	import { slowText } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { speakers, live, onchange }: { speakers: MicSpeakers; live: RoomState; onchange: () => void } = $props();

	const slow = $derived(slowText(speakers.delay));
	const micName = (id: string) => {
		const mic = live.mics.find((item) => item.id === id);
		return mic ? wordMic(mic) : id;
	};
</script>

{#if speakers.tipOpen}
	<div class="tip" role="dialog" aria-labelledby="tip-title">
		<strong id="tip-title">{m.monitor_tip_title()}</strong>
		<ul>
			<li>{m.monitor_tip_placement()}</li>
			<li>{m.monitor_tip_mixer()}</li>
			<li>{m.monitor_tip_phones()}</li>
		</ul>
		<div class="actions">
			<button class="button" onclick={() => (speakers.tipOpen = false)}>{m.monitor_not_now()}</button>
			<button class="button primary" onclick={() => speakers.acceptTip()}>{m.monitor_turn_on()}</button>
		</div>
	</div>
{/if}

{#if speakers.settings.on}
	{#if !speakers.monitor}
		<p class="note warn">{m.monitor_unavailable()}</p>
	{:else if !speakers.here}
		<p class="note">{m.monitor_other_screen()}</p>
	{:else}
		<p class="note">{m.monitor_browser()}</p>

		{#each speakers.howling as howl (howl.id)}
			<div class="banner" role="alert">
				<TriangleAlert size={20} aria-hidden="true" />
				<div class="text">
					<strong>{m.monitor_squeal({ mic: micName(howl.id) })}</strong>
					<span class="note">{howl.cut ? m.monitor_squeal_cut_note() : m.monitor_squeal_note()}</span>
				</div>
				<button class="button" onclick={() => (speakers.howling = speakers.howling.filter((x) => x.id !== howl.id))}>{m.monitor_ok()}</button>
			</div>
		{/each}

		{#if slow}
			<div class="banner" role="status">
				<TriangleAlert size={20} aria-hidden="true" />
				<div class="text">
					<strong>{m.monitor_late()}</strong>
					<span class="note">{slow}</span>
				</div>
				<button class="button" onclick={onchange}>{m.monitor_change()}</button>
			</div>
		{/if}

		{#if speakers.problem || speakers.status?.error}
			<p class="note warn" role="alert">{m.monitor_failed({ error: speakers.problem ?? speakers.status?.error ?? '' })}</p>
		{/if}
	{/if}
{/if}

<style>
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.warn {
		color: var(--gold);
	}
	.button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.4rem;
		min-height: var(--tap);
		padding: 0 1rem;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--surface-2);
	}
	.button.primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
		font-weight: 700;
	}
	.tip,
	.banner {
		display: flex;
		gap: 0.6rem;
		padding: 0.75rem 0.9rem;
		border-radius: var(--radius);
		background: var(--surface-2);
		border: 1px solid var(--border-strong);
	}
	.tip {
		flex-direction: column;
	}
	.tip ul {
		margin: 0;
		padding-inline-start: 1.2rem;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
	}
	.banner {
		align-items: center;
		border-color: var(--gold);
	}
	.banner :global(svg) {
		color: var(--gold);
		flex: none;
	}
</style>
