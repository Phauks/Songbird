<script lang="ts">
	// One setting: its name and an optional note on the left, its control on the right (approved
	// Settings mockup, boards SetB2, Trevor 2026-12-05; "unify these subsetting menus to use the same
	// components"). Every setting in the Settings sections is one of these, so they all line up.
	// `wide` puts the control under the words at full width, for controls too big for the side
	// (tiles, mic cards). In a narrow space (a phone) every control goes under its words.
	// The control can name itself with the id given to the children snippet (aria-labelledby).
	// `sub` indents the row under the one before it, for settings that only work when that one is on.
	import type { Snippet } from 'svelte';

	let {
		title,
		note,
		wide = false,
		dim = false,
		sub = false,
		children
	}: {
		title: string;
		note?: string;
		wide?: boolean;
		/** Greys the name while the setting can't be used yet. */
		dim?: boolean;
		sub?: boolean;
		children?: Snippet<[string]>;
	} = $props();

	const id = $props.id();
</script>

<div class="setrow" class:wide class:sub>
	<div class="words">
		<span class="name" {id} class:dim>{title}</span>
		{#if note}<span class="note">{note}</span>{/if}
	</div>
	{#if children}<div class="control">{@render children(id)}</div>{/if}
</div>

<style>
	.setrow {
		display: flex;
		align-items: center;
		gap: 0.6rem 1.25rem;
		min-height: var(--tap);
	}
	.sub {
		padding-inline-start: 1rem;
		border-inline-start: 2px solid var(--border);
		margin-inline-start: 0.25rem;
	}
	.words {
		flex: 1 1 14rem;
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
	.note {
		color: var(--muted);
		font-size: var(--text-note);
		line-height: 1.35;
	}
	.control {
		flex: 0 1 auto;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		min-width: 0;
	}
	/* A joined bar of choices keeps its words on one line where the row has room: the setting's
	   name wraps first (found 2026-12-10 at 1280px wide: "Show button" broke over two lines). The
	   name still keeps a share of the row. */
	@container setting (min-width: 561px) {
		.control:has(> :global(.segments)) {
			flex-shrink: 0;
			max-width: calc(100% - 9rem);
		}
	}
	/* Pick lists and steppers on the right take a steady width, so the rows' controls line up. */
	.control > :global(select),
	.control > :global(.stepper) {
		width: 14rem;
		max-width: 100%;
	}
	.wide {
		flex-direction: column;
		align-items: stretch;
	}
	.wide .words {
		flex: none;
	}
	.wide .control {
		justify-content: stretch;
	}
	.wide .control > :global(*) {
		flex: 1;
	}
	.wide .control > :global(select) {
		width: 100%;
	}
	/* A narrow space: the control goes under its words. Switches stay at the side. */
	@container setting (max-width: 560px) {
		.setrow:not(:has(> .control > :global([role='switch']:only-child))) {
			flex-direction: column;
			align-items: stretch;
		}
		.setrow:not(:has(> .control > :global([role='switch']:only-child))) .words {
			flex: none;
		}
		.setrow:not(:has(> .control > :global([role='switch']:only-child))) .control {
			justify-content: stretch;
		}
		.setrow:not(:has(> .control > :global([role='switch']:only-child))) .control > :global(*) {
			flex: 1;
		}
		.control > :global(select) {
			width: 100%;
		}
	}
</style>
