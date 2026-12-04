<script lang="ts">
	// A setting that is on or off: a bold title, a small note under it, and the Switch at the end.
	// Pass `note` for plain words, or put your own words inside instead (they replace the note).
	// `divided` draws a thin line above the row, for lists of settings; `dim` greys the title
	// when the setting cannot be used yet.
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
		children
	}: {
		title: string;
		note?: string;
		checked: boolean;
		onclick: () => void;
		disabled?: boolean;
		dim?: boolean;
		divided?: boolean;
		children?: Snippet;
	} = $props();

	const id = $props.id();
</script>

<div class="row" class:divided>
	<div class="text">
		<strong {id} class:dim>{title}</strong>
		{#if children}{@render children()}{:else if note}<span class="note">{note}</span>{/if}
	</div>
	<Switch {checked} {disabled} labelledby={id} {onclick} />
</div>

<style>
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.divided {
		padding-top: 0.75rem;
		border-top: 1px solid var(--border);
	}
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.dim {
		color: var(--faint);
	}
	.note,
	.text :global(.note) {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
