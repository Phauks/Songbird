<script lang="ts" generics="T extends string | number | boolean">
	// Pick one of a few choices. Three looks share one behavior:
	// - `buttons`: a row of outlined buttons (the default),
	// - `chips`: a row of round pills,
	// - `tiles`: a grid of boxes, each at least `min` wide, good with a `detail` line,
	// - `segments`: one joined bar split into equal parts (mixer mockup, 2026-12-04).
	// `title` puts a small heading above and names the group; otherwise pass `label`.
	// Colors and sizes come from tokens.css and classes.css (.btn, .chip).
	// An item's `tag` is a small pill after its label, such as Recommended.
	type Item = { value: T; label: string; detail?: string; tag?: string };

	let {
		items,
		value,
		onpick,
		title,
		label,
		look = 'buttons',
		min = '8rem',
		align = 'center',
		disabled = false
	}: {
		items: readonly Item[];
		/** The picked value; it may be one the list does not show (then nothing is picked). */
		value: unknown;
		onpick: (value: T) => void;
		title?: string;
		label?: string;
		look?: 'buttons' | 'chips' | 'tiles' | 'segments';
		min?: string;
		align?: 'center' | 'start';
		disabled?: boolean;
	} = $props();

	const id = $props.id();
</script>

{#snippet group()}
	<div class="group {look}" role="group" aria-label={title ? undefined : label} aria-labelledby={title ? id : undefined} style:--min={min}>
		{#each items as item (item.value)}
			<button
				class={look === 'buttons' ? 'btn ghost' : look === 'chips' ? 'chip' : look === 'segments' ? 'segment' : 'tile'}
				class:detailed={!!item.detail}
				class:start={align === 'start'}
				class:selected={item.value === value}
				aria-pressed={item.value === value}
				{disabled}
				onclick={() => onpick(item.value)}
			>
				{#if item.detail}<strong>{item.label}{#if item.tag}<span class="tag">{item.tag}</span>{/if}</strong><span class="detail">{item.detail}</span>{:else}{item.label}{#if item.tag}<span class="tag">{item.tag}</span>{/if}{/if}
			</button>
		{/each}
	</div>
{/snippet}

{#if title}
	<div class="choice">
		<span class="title" {id}>{title}</span>
		{@render group()}
	</div>
{:else}
	{@render group()}
{/if}

<style>
	.choice {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.title {
		font-weight: 700;
		color: var(--text-soft);
		font-size: var(--text-note);
	}
	.group {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.group.chips {
		gap: 0.4rem;
	}
	.group.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(var(--min), 1fr));
		gap: 0.4rem;
	}
	.group.segments {
		display: grid;
		grid-auto-columns: minmax(0, 1fr);
		grid-auto-flow: column;
		gap: 3px;
		padding: 3px;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--bg);
	}
	.segment {
		min-height: calc(var(--tap) - 2px);
		padding: 0 0.9rem;
		border: none;
		border-radius: calc(var(--radius) - 3px);
		background: transparent;
		color: var(--text);
		font: inherit;
		cursor: pointer;
	}
	.segment.selected {
		background: var(--accent);
		color: var(--accent-ink);
		font-weight: 700;
	}
	.segment:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.segment:focus-visible {
		outline: 3px solid var(--pink);
		outline-offset: 1px;
	}
	.detailed {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.1rem;
	}
	.btn.detailed {
		align-items: flex-start;
		text-align: start;
		padding-block: 0.4rem;
	}
	.btn.detailed strong {
		font-weight: 400;
	}
	.tile {
		min-height: var(--tap);
		padding: 0.4rem 0.6rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--surface-2);
	}
	.tile.detailed {
		min-height: 52px;
	}
	.tile.selected {
		border: 2px solid var(--accent);
		background: var(--accent-soft);
	}
	.start {
		align-items: flex-start;
		text-align: start;
	}
	.detail {
		font-size: var(--text-small);
		color: var(--muted);
	}
	.selected .detail {
		color: var(--pink);
	}
	.tag {
		display: inline-block;
		margin-inline-start: 0.5rem;
		padding: 0.05rem 0.5rem;
		border-radius: var(--radius-pill);
		background: var(--accent);
		color: var(--accent-ink);
		font-size: 0.75rem;
		font-weight: 700;
		vertical-align: 0.1em;
	}
	.segment.detailed {
		min-height: 52px;
		padding-block: 0.3rem;
	}
	.segment.selected .detail {
		color: var(--accent-ink);
	}
</style>
