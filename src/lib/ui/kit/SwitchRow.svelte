<script lang="ts">
	// A setting that is on or off: a SettingRow with the Switch at the end, so it lines up with every
	// other setting. Pass `note` for plain words, or put your own words inside instead (they replace
	// the note). `divided` draws a thin line above the row when it is not in a SettingGroup (which
	// draws its own); `dim` greys the title when the setting cannot be used yet; `sub` indents it
	// under the setting it depends on.
	import type { Snippet } from 'svelte';
	import Switch from './Switch.svelte';

	let {
		title,
		note,
		checked,
		onclick,
		disabled = false,
		dim = false,
		divided = false,
		sub = false,
		children
	}: {
		title: string;
		note?: string;
		checked: boolean;
		onclick: () => void;
		disabled?: boolean;
		dim?: boolean;
		divided?: boolean;
		sub?: boolean;
		children?: Snippet;
	} = $props();

	const id = $props.id();
</script>

<div class="row" class:divided class:sub>
	<div class="text">
		<span class="name" {id} class:dim>{title}</span>
		{#if children}{@render children()}{:else if note}<span class="note">{note}</span>{/if}
	</div>
	<Switch {checked} {disabled} labelledby={id} {onclick} />
</div>

<style>
	/* The same sizes as SettingRow.svelte. */
	.row {
		display: flex;
		align-items: center;
		gap: 1.25rem;
		min-height: var(--tap);
	}
	.divided {
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}
	.sub {
		padding-inline-start: 1rem;
		border-inline-start: 2px solid var(--border);
		margin-inline-start: 0.25rem;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.name {
		font-weight: 700;
	}
	.dim {
		color: var(--faint);
	}
	.note,
	.text :global(.note) {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
		line-height: 1.35;
	}
</style>
