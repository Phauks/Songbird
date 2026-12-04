<script lang="ts">
	// A checkbox with its words beside it, used across the host screen's settings.
	// `onchange` gets the new value; `bind:checked` works too. `tone` dims or bolds the words.
	import type { Snippet } from 'svelte';

	let {
		checked = $bindable(false),
		onchange,
		disabled = false,
		tone,
		children
	}: {
		checked?: boolean;
		onchange?: (checked: boolean) => void;
		disabled?: boolean;
		tone?: 'muted' | 'strong';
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
	{@render children()}
</label>

<style>
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.check input {
		width: var(--check-size);
		height: var(--check-size);
		accent-color: var(--accent);
	}
	.muted {
		color: var(--faint);
	}
	.strong {
		font-weight: 700;
	}
</style>
