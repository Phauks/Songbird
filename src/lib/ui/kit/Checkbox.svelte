<script lang="ts">
	// A checkbox with its words beside it, used across the host screen's settings.
	// `onchange` gets the new value; `bind:checked` works too. `tone` dims or bolds the words, and
	// `note` adds a smaller line under them.
	import type { Snippet } from 'svelte';

	let {
		checked = $bindable(false),
		onchange,
		disabled = false,
		tone,
		note,
		children
	}: {
		checked?: boolean;
		onchange?: (checked: boolean) => void;
		disabled?: boolean;
		tone?: 'muted' | 'strong';
		note?: string;
		children: Snippet;
	} = $props();
</script>

<label class="check {tone}">
	<input
		type="checkbox"
		bind:checked
		{disabled}
		onchange={(event) => onchange?.(event.currentTarget.checked)}
	/>
	{#if note}
		<span class="words">{@render children()}<span class="note">{note}</span></span>
	{:else}
		{@render children()}
	{/if}
</label>

<style>
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.check input {
		flex: none;
		margin: 0;
		width: var(--check-size);
		height: var(--check-size);
		accent-color: var(--accent);
	}
	.words {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		padding-block: 0.4rem;
	}
	.note {
		color: var(--muted);
		font-size: var(--text-note);
	}
	.muted {
		color: var(--faint);
	}
	.strong {
		font-weight: 700;
	}
</style>
