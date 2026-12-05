<script lang="ts">
	// A part of a card that folds away with a tap on its heading (approved mixer mockup,
	// 2026-12-04). Folded, the heading still shows `summary`, such as the preset in use. With a
	// `remember` key, this browser keeps whether it is open. `open` can be bound to open it from
	// outside. With `keep`, what is inside stays running while folded (for parts that hold live
	// devices, such as mic inputs), only hidden.
	import type { Component, Snippet } from 'svelte';
	import type { LucideProps } from '@lucide/svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';

	let {
		title,
		summary = '',
		remember,
		open = $bindable(true),
		keep = false,
		look = 'label',
		icon: Icon,
		children
	}: {
		title: string;
		summary?: string;
		/** A short key, unique on this screen, to keep the open state in this browser. */
		remember?: string;
		/** Whether it starts open; bind it to open or fold it from outside. */
		open?: boolean;
		/** Keep what is inside running while folded. */
		keep?: boolean;
		/** `eyebrow`: the small pink capitals line; `label`: a plain bold label; `title`: a card title,
		 * for a whole card that folds (CardTitle's look). */
		look?: 'eyebrow' | 'label' | 'title';
		/** For `title`: a Lucide icon before it, as CardTitle has. */
		icon?: Component<LucideProps>;
		children: Snippet;
	} = $props();

	const key = $derived(remember ? `songbird:fold:${remember}` : null);

	function saved(): boolean | null {
		if (!key) return null;
		try {
			const value = localStorage.getItem(key);
			return value === null ? null : value === 'open';
		} catch {
			return null;
		}
	}

	{
		const stored = saved();
		// svelte-ignore state_referenced_locally
		if (stored !== null) open = stored;
	}
	const id = $props.id();

	function toggle() {
		open = !open;
	}

	// Keep the open state in this browser once it changes, however it changed.
	let first = true;
	$effect(() => {
		const value = open;
		if (first || !key) {
			first = false;
			return;
		}
		try {
			localStorage.setItem(key, value ? 'open' : 'closed');
		} catch {
			// Remembering is a nicety; without storage it starts as given next time.
		}
	});
</script>

<div class="fold">
	{#snippet head()}
		<button class="head" aria-expanded={open} aria-controls={id} onclick={toggle}>
			<span class={look}>{#if Icon}<Icon size={22} aria-hidden="true" />{/if}{title}</span>
			<span class="end">
				{#if summary}<span class="summary">{summary}</span>{/if}
				<span class="chevron" class:open><ChevronDown size={20} aria-hidden="true" /></span>
			</span>
		</button>
	{/snippet}
	{#if look === 'title'}<h2 class="heading">{@render head()}</h2>{:else}{@render head()}{/if}
	<div {id} hidden={!open}>
		{#if open || keep}{@render children()}{/if}
	</div>
</div>

<style>
	.fold {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.head {
		width: 100%;
		min-height: var(--tap);
		padding: 0;
		border: none;
		background: transparent;
		color: var(--text);
		font: inherit;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		cursor: pointer;
		text-align: start;
	}
	.eyebrow {
		font-size: var(--text-small);
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--pink);
	}
	.heading {
		margin: 0;
		font-size: inherit;
	}
	.title {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-family: var(--font-display);
		font-size: var(--text-title);
		font-weight: 700;
	}
	.title :global(svg) {
		flex: none;
		color: var(--title-icon);
	}
	.label {
		font-weight: 700;
		color: var(--text-soft);
		font-size: var(--text-note);
	}
	.head > span:first-child {
		flex: none;
		white-space: nowrap;
	}
	.end {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.summary {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.chevron {
		display: inline-flex;
		transition: transform 0.15s;
	}
	.chevron.open {
		transform: rotate(180deg);
	}
	.head:focus-visible {
		outline: 3px solid var(--pink);
		outline-offset: 2px;
		border-radius: var(--radius);
	}
</style>
