<script lang="ts">
	// An (i) button beside a heading that shows one line about it, such as how Top songs are ranked
	// (approved mockup, Trevor 2026-12-05: "when showing top songs for an artist, can we show how we
	// calculated that"). Tap again, Escape or a tap elsewhere hides it.
	import { Info } from '#lib/ui/icons.ts';

	let { label, text }: { label: string; text: string } = $props();

	let open = $state(false);
	let root = $state<HTMLElement | null>(null);
	const noteId = $props.id();

	function away(event: PointerEvent) {
		if (open && root && !root.contains(event.target as Node)) open = false;
	}
</script>

<svelte:window onpointerdown={away} onkeydown={(event) => event.key === 'Escape' && (open = false)} />

<span class="info" bind:this={root}>
	<button class="btn icon plain" class:on={open} aria-label={label} aria-expanded={open} aria-controls={noteId} onclick={() => (open = !open)}>
		<Info size={18} aria-hidden="true" />
	</button>
	<span class="note" id={noteId} role="note" hidden={!open}>{text}</span>
</span>

<style>
	.info {
		position: relative;
		display: inline-flex;
	}
	.plain {
		border-color: transparent;
		background: none;
		color: var(--muted);
	}
	.plain.on {
		color: var(--pink);
		background: var(--surface-2);
	}
	.note {
		position: absolute;
		top: calc(100% + 0.25rem);
		inset-inline-start: 0;
		z-index: 5;
		width: min(21rem, 80vw);
		padding: 0.7rem 0.85rem;
		border-radius: var(--radius);
		border: 1px solid var(--border-strong);
		background: var(--select-list-bg);
		box-shadow: 0 18px 50px var(--scrim);
		color: var(--text);
		font-size: var(--text-small);
		line-height: 1.45;
	}
	.note[hidden] {
		display: none;
	}
</style>
