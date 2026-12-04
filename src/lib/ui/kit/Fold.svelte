<script lang="ts">
	// A part of a card that folds away with a tap on its heading (approved mixer mockup,
	// 2026-12-04). Folded, the heading still shows `summary`, such as the preset in use. With a
	// `remember` key, this browser keeps whether it is open.
	import type { Snippet } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';

	let {
		title,
		summary = '',
		remember,
		open: startOpen = true,
		look = 'label',
		children
	}: {
		title: string;
		summary?: string;
		/** A short key, unique on this screen, to keep the open state in this browser. */
		remember?: string;
		open?: boolean;
		/** `eyebrow`: the small pink capitals line; `label`: a plain bold label. */
		look?: 'eyebrow' | 'label';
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

	// svelte-ignore state_referenced_locally
	let open = $state(saved() ?? startOpen);
	const id = $props.id();

	function toggle() {
		open = !open;
		if (!key) return;
		try {
			localStorage.setItem(key, open ? 'open' : 'closed');
		} catch {
			// Remembering is a nicety; without storage it starts as given next time.
		}
	}
</script>

<div class="fold">
	<button class="head" aria-expanded={open} aria-controls={id} onclick={toggle}>
		<span class={look}>{title}</span>
		<span class="end">
			{#if summary}<span class="summary">{summary}</span>{/if}
			<span class="chevron" class:open><ChevronDown size={20} aria-hidden="true" /></span>
		</span>
	</button>
	<div {id} hidden={!open}>
		{#if open}{@render children()}{/if}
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
	.label {
		font-weight: 700;
		color: var(--text-soft);
		font-size: var(--text-note);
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
