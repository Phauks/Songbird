<script lang="ts">
	// A small label above one control: a select, a slider or a text box.
	// The control goes inside; clicking the words focuses it. `grow` lets the field
	// stretch to fill a row. Pick lists themselves are styled in classes.css (select).
	import type { Snippet } from 'svelte';

	let { label, grow = false, children }: { label: string; grow?: boolean; children: Snippet } = $props();
</script>

<label class="field" class:grow>
	<span class="label">{label}</span>
	{@render children()}
</label>

<style>
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.label {
		color: var(--muted);
		font-size: var(--text-note);
		line-height: 1.35;
	}
	.grow {
		flex: 1 1 13rem;
		min-width: 0;
	}
	.field :global(input[type='range']) {
		min-height: var(--tap);
		accent-color: var(--accent);
	}
	.field :global(input[type='text']) {
		min-height: var(--tap);
	}
</style>
