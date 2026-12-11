<script lang="ts">
	// Settings > Song parts (approved mockup "Separation model setting", Trevor 2026-12-11: "looks
	// fine"; https://claude.ai/artifact/6qySTL9d9ynh7gqkVF7CED): the model that splits each song into
	// its six parts on the rented GPU. The choices and their evidence are in
	// src/lib/core/prep/separation-model.ts; the host's object keeps them (relay/src/song-parts-settings.ts).
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import { DEFAULT_SEPARATION_MODEL, isSeparationModel, type SeparationModel } from '#lib/core/prep/separation-model.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { hostKey }: { hostKey: string } = $props();

	let model = $state<SeparationModel | null>(null);
	let failed = $state(false);

	async function call(method: 'GET' | 'POST', body?: unknown): Promise<void> {
		if (!hostKey) return;
		try {
			const response = await fetch('/api/song-parts/settings', {
				method,
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			const answer = (await response.json().catch(() => null)) as { model?: unknown } | null;
			failed = !response.ok || !isSeparationModel(answer?.model);
			if (!failed && isSeparationModel(answer?.model)) model = answer.model;
		} catch {
			failed = true;
		}
	}

	$effect(() => {
		void call('GET');
	});

	function pick(choice: SeparationModel) {
		const before = model;
		model = choice;
		void call('POST', { model: choice }).then(() => {
			if (failed) model = before;
		});
	}

	const items = $derived([
		{ value: 'bs-roformer-sw' as const, label: m.song_parts_model_sw(), detail: m.song_parts_model_sw_note() },
		{ value: 'htdemucs6' as const, label: m.song_parts_model_htdemucs(), detail: m.song_parts_model_htdemucs_note() }
	]);
</script>

<section class="card song-parts-settings" aria-labelledby="song-parts-settings-title">
	<CardTitle id="song-parts-settings-title">{m.settings_song_parts()}</CardTitle>
	<SettingGroup title={m.song_parts_model_title()}>
		<div class="choices">
			<Choices look="tiles" align="start" min="16rem" label={m.song_parts_model_title()} {items} value={model ?? DEFAULT_SEPARATION_MODEL} disabled={model === null} onpick={pick} />
		</div>
		<p class="note">{m.song_parts_model_applies()}</p>
	</SettingGroup>
	{#if failed}<p class="warn" role="alert">{m.song_parts_failed()}</p>{/if}
</section>

<style>
	/* The section's first heading sits at the top of the card (Settings gives card headings space above). */
	.song-parts-settings.card :global(.setgroup:first-of-type > h3) {
		margin-top: 0;
	}
	.choices :global(.tile.detailed) {
		min-height: 5.5rem;
		justify-content: flex-start;
		padding: 0.7rem 0.85rem;
		gap: 0.25rem;
	}
	.choices :global(.tile .detail) {
		line-height: 1.35;
	}
	.note {
		margin: 0.6rem 0 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.warn {
		margin: 0.5rem 0 0;
		color: var(--gold);
		font-size: var(--text-note);
	}
</style>
