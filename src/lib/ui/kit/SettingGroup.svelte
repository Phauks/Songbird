<script lang="ts">
	// A group of settings under a small pink heading, with thin lines between its rows and an
	// optional footnote (approved Settings mockup, boards SetB2, Trevor 2026-12-05). The rows are
	// SettingRow and SwitchRow. Every Settings section is made of these.
	import type { Snippet } from 'svelte';

	let { title, note, children }: { title?: string; note?: string; children: Snippet } = $props();
	const id = $props.id();
</script>

<section class="setgroup" aria-labelledby={title ? id : undefined}>
	{#if title}<h3 class="eyebrow" {id}>{title}</h3>{/if}
	<div class="rows">{@render children()}</div>
	{#if note}<p class="foot">{note}</p>{/if}
</section>

<style>
	.setgroup {
		container: setting / inline-size;
		display: flex;
		flex-direction: column;
	}
	.setgroup + :global(.setgroup) {
		margin-top: 1.5rem;
	}
	h3 {
		margin: 0 0 0.25rem;
	}
	.rows {
		display: flex;
		flex-direction: column;
	}
	/* Each row gets the same space; rows outside a group (party games, mic cards) keep their own. */
	.rows > :global(*) {
		padding-block: 0.7rem;
	}
	.rows > :global(* + *) {
		border-top: 1px solid var(--border);
	}
	.foot {
		margin: 0.4rem 0 0;
		color: var(--muted);
		font-size: var(--text-note);
		line-height: 1.4;
	}
</style>
