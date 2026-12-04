<script lang="ts">
	// Saving a mixer preset (approved mixer mockup, 2026-12-04, board C): a name, what the preset
	// keeps, and the presets saved in this browser, each with a Delete button. Built-in presets
	// are always there and can't be deleted.
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import Field from '#lib/ui/kit/Field.svelte';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { typing } from '#lib/client/keyboard.ts';
	import { MAX_PRESET_NAME } from '#lib/core/sound/mixer.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		title,
		keeps,
		note,
		saved,
		onsave,
		ondelete,
		onclose
	}: {
		title: string;
		/** What the new preset keeps, one line each, such as "Drums · 40%". */
		keeps: readonly string[];
		/** Which presets are built in. */
		note: string;
		saved: readonly { name: string; detail: string }[];
		/** Saves under the name; false keeps the sheet open (an empty name). */
		onsave: (name: string) => boolean;
		ondelete: (name: string) => void;
		onclose: () => void;
	} = $props();

	let name = $state('');

	function save() {
		if (onsave(name)) onclose();
	}
</script>

<Sheet {title} {onclose}>
	<div class="body">
		<Field label={m.mix_preset_name()}>
			<input class="name" bind:value={name} {@attach typing({ onenter: save, maxGraphemes: MAX_PRESET_NAME })} />
		</Field>

		<div class="keeps">
			<span class="label">{m.mix_preset_levels()}</span>
			<ul>
				{#each keeps as line (line)}<li>{line}</li>{/each}
			</ul>
		</div>

		<div class="actions">
			<button class="btn ghost" onclick={onclose}>{m.common_cancel()}</button>
			<button class="btn primary" disabled={!name.trim()} onclick={save}>{m.common_save()}</button>
		</div>

		<div class="saved">
			<span class="label">{m.mix_saved_here()}</span>
			{#each saved as preset (preset.name)}
				<div class="row">
					<span class="words"><strong dir="auto">{preset.name}</strong><span class="note">{preset.detail}</span></span>
					<button class="btn ghost icon delete" aria-label={m.mix_delete_preset({ name: preset.name })} onclick={() => ondelete(preset.name)}>
						<Trash2 size={18} aria-hidden="true" />
					</button>
				</div>
			{/each}
			<p class="note">{note}</p>
		</div>
	</div>
</Sheet>

<style>
	.body {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.name {
		min-height: var(--tap);
		box-sizing: border-box;
		padding: 0 0.85rem;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--bg);
		color: var(--text);
		font: inherit;
		font-size: 1.05rem;
	}
	.keeps {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		padding: 0.75rem 0.85rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.keeps ul {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
		gap: 0.2rem 1rem;
		font-variant-numeric: tabular-nums;
	}
	.label {
		font-weight: 700;
		color: var(--text-soft);
		font-size: var(--text-note);
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.6rem;
	}
	.saved {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		padding-block: 0.35rem;
		padding-inline: 0.85rem 0.35rem;
		border-radius: var(--radius);
		background: var(--surface-2);
	}
	.words {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.delete {
		color: var(--bad-text);
	}
</style>
