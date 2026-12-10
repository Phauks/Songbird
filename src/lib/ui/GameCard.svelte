<script lang="ts">
	// One game's card in Games (Games layout mockup, 2026-12-10; Trevor: "why not just have the
	// individual games toggled on or off? would rather you could see everything"). Every game
	// always shows its card: its name, one line on what it does, and its own switch. Its settings
	// sit under that only while the game is on. The games' own rules are in docs/party.md.
	import type { Component, Snippet } from 'svelte';
	import type { LucideProps } from '@lucide/svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Switch from '#lib/ui/kit/Switch.svelte';

	let {
		icon,
		title,
		note,
		checked,
		onclick,
		open = checked,
		children
	}: {
		icon: Component<LucideProps>;
		title: string;
		note: string;
		checked: boolean;
		onclick: () => void;
		/** Whether the settings show; follows the switch unless told otherwise. */
		open?: boolean;
		children?: Snippet;
	} = $props();

	const id = $props.id();
</script>

<section class="card game" aria-labelledby={id}>
	<div class="head">
		<div class="text">
			<CardTitle {id} {icon}>{title}</CardTitle>
			<p class="note">{note}</p>
		</div>
		<Switch {checked} labelledby={id} {onclick} />
	</div>
	{#if open && children}{@render children()}{/if}
</section>

<style>
	.game {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.text {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		min-width: 0;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
