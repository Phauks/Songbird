<script lang="ts">
	// Admin's "Audio processing" card, from the approved song prep switches mockup (Trevor,
	// 2026-12-03: "looks good", title "Audio processing";
	// https://claude.ai/artifact/CQPRFSWx6GF2uHZZjHse38). Each step of getting a song ready can be
	// switched off (Trevor, 2026-12-03). With vocal removal off the other steps have no stems to
	// work on, so they grey out. Settings live on the room server (/api/prep/settings).
	import AudioWaveform from '@lucide/svelte/icons/audio-waveform';
	import { DEFAULT_PREP_SETTINGS, type PrepSettings } from '#lib/core/prep.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { hostKey }: { hostKey: string } = $props();

	type Step = keyof PrepSettings;
	const STEPS: { key: Step; title: () => string; on: () => string; off: () => string; needsStems: boolean }[] = [
		{ key: 'separation', title: m.audioproc_separation, on: m.audioproc_separation_on, off: m.audioproc_separation_off, needsStems: false },
		{ key: 'melody', title: m.audioproc_melody, on: m.audioproc_melody_on, off: m.audioproc_melody_off, needsStems: true },
		{ key: 'lyrics', title: m.audioproc_lyrics, on: m.audioproc_lyrics_on, off: m.audioproc_lyrics_off, needsStems: true },
		{ key: 'visuals', title: m.audioproc_visuals, on: m.audioproc_visuals_on, off: m.audioproc_visuals_off, needsStems: true },
		{ key: 'beats', title: m.audioproc_beats, on: m.audioproc_beats_on, off: m.audioproc_beats_off, needsStems: true }
	];

	let settings = $state<PrepSettings>({ ...DEFAULT_PREP_SETTINGS });
	let error = $state<string | null>(null);
	let busy = $state(false);

	$effect(() => {
		void load();
	});

	async function load() {
		try {
			const response = await fetch('/api/prep/settings');
			if (response.ok) settings = { ...DEFAULT_PREP_SETTINGS, ...((await response.json()) as Partial<PrepSettings>) };
		} catch {
			error = m.common_server_unreachable();
		}
	}

	async function toggle(key: Step) {
		const before = settings;
		settings = { ...settings, [key]: !settings[key] };
		busy = true;
		error = null;
		try {
			const response = await fetch('/api/prep/settings', {
				method: 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: JSON.stringify({ [key]: settings[key] })
			});
			if (!response.ok) throw new Error(String(response.status));
			settings = { ...DEFAULT_PREP_SETTINGS, ...((await response.json()) as Partial<PrepSettings>) };
		} catch {
			settings = before;
			error = m.common_did_not_work();
		} finally {
			busy = false;
		}
	}
</script>

<section class="card audio" aria-labelledby="audioproc-title">
	<h2 id="audioproc-title"><AudioWaveform size={22} aria-hidden="true" /> {m.audioproc_title()}</h2>
	<p class="note">{m.audioproc_note()}</p>

	{#each STEPS as step (step.key)}
		{@const blocked = step.needsStems && !settings.separation}
		{@const on = settings[step.key]}
		<div class="row" class:blocked>
			<div class="text">
				<strong id="audioproc-{step.key}">{step.title()}</strong>
				{#if blocked}<span class="needs">{m.audioproc_needs_separation()}</span>
				{:else}<span class="note">{on ? step.on() : step.off()}</span>{/if}
			</div>
			<button
				class="switch"
				role="switch"
				aria-checked={on && !blocked}
				aria-labelledby="audioproc-{step.key}"
				disabled={blocked || busy}
				onclick={() => toggle(step.key)}
			>
				<span></span>
			</button>
		</div>
	{/each}

	{#if error}<p class="error" role="alert">{error}</p>{/if}
	<p class="foot">{m.audioproc_applies()}</p>
</section>

<style>
	.audio {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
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
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.blocked strong {
		color: var(--faint);
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}
	.needs {
		color: var(--gold);
		font-size: 0.9rem;
	}
	.error {
		margin: 0;
		color: var(--danger);
		font-size: 0.9rem;
	}
	.foot {
		margin: 0;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--surface-2);
		color: var(--text-soft);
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
	.switch:disabled {
		opacity: 0.45;
	}
</style>
