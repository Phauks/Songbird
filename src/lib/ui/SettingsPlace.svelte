<script lang="ts" module>
	import type { Component, Snippet } from 'svelte';
	import type { CardId } from '#lib/core/host/places.ts';

	/** One section of Settings: its card, its name and line in the list, and its color. */
	export type SettingsSection = {
		card: CardId;
		label: string;
		note: string;
		icon: Component<{ size?: number; 'aria-hidden'?: 'true' }>;
		/** A color token, such as var(--blue), for the section's icon. */
		tone: string;
		/** A line above this section in the list, between groups of sections. */
		rule?: boolean;
		body: Snippet;
	};
</script>

<script lang="ts">
	// The Settings place (approved Settings mockup, Trevor 2026-12-05: "B is better long term, but it
	// needs to look better", https://claude.ai/artifact/XdNuMoNr1PUkq5nsUgxGM1#page-settingsab): a
	// list of sections on the left and the open one on the right. On narrow screens the list shows
	// first and a section opens over it, with Back. No search (Trevor, 2026-12-05).
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { ChevronLeft, ChevronRight } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { sections }: { sections: SettingsSection[] } = $props();

	const picked = $derived(sections.find((section) => section.card === hostPlace.settingsSection) ?? null);
	/** Wide screens always show a section: the one picked, or the first. */
	const shown = $derived(picked ?? sections[0] ?? null);

	let heading = $state<HTMLElement | null>(null);

	async function open(card: CardId) {
		hostPlace.settingsSection = card;
		// On narrow screens the list goes away, so move focus to the section's name.
		heading?.focus({ preventScroll: true });
	}
</script>

{#snippet tile(section: SettingsSection, size: number)}
	{@const Icon = section.icon}
	<span class="tile" style:--tone={section.tone} style:--tile={`${size}px`}><Icon size={Math.round(size / 2)} aria-hidden="true" /></span>
{/snippet}

<div class="settings" class:picked={!!picked}>
	<nav class="list" aria-label={m.settings_sections()}>
		{#each sections as section (section.card)}
			<button class="item" class:rule={section.rule} aria-current={shown?.card === section.card ? 'true' : undefined} onclick={() => open(section.card)}>
				{@render tile(section, 40)}
				<span class="words">
					<strong>{section.label}</strong>
					<span class="note">{section.note}</span>
				</span>
				<span class="go" aria-hidden="true"><ChevronRight size={18} /></span>
			</button>
		{/each}
	</nav>

	{#if shown}
		<section class="pane" aria-labelledby="settings-section-title">
			<header>
				<button class="btn ghost icon back" aria-label={m.settings_back()} onclick={() => (hostPlace.settingsSection = null)}>
					<ChevronLeft size={22} aria-hidden="true" />
				</button>
				{@render tile(shown, 52)}
				<span class="words">
					<h2 id="settings-section-title" tabindex="-1" bind:this={heading}>{shown.label}</h2>
					<span class="note">{shown.note}</span>
				</span>
			</header>
			{#key shown.card}
				<div class="slot body" data-card={shown.card} tabindex="-1">{@render shown.body()}</div>
			{/key}
		</section>
	{/if}
</div>

<style>
	.settings {
		display: grid;
		grid-template-columns: 300px minmax(0, 1fr);
		gap: 24px;
		align-items: start;
	}
	.list {
		/* Stays in view while a long section scrolls. The top is above where the list already sits
		   (below the top bar plus the page's padding), so it never moves while the page is at
		   the top, however tall the open section is. */
		position: sticky;
		top: calc(var(--bar-h) + var(--page-pad));
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding-inline-end: 16px;
		border-inline-end: 1px solid var(--surface-3);
		min-height: 60vh;
	}
	.item {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 60px;
		padding: 8px 12px;
		border: 0;
		border-radius: var(--radius);
		background: transparent;
		color: var(--text-soft);
		font: inherit;
		text-align: start;
	}
	.item.rule {
		margin-top: 9px;
		position: relative;
	}
	.item.rule::before {
		content: '';
		position: absolute;
		inset-inline: 12px;
		top: -6px;
		border-top: 1px solid var(--surface-3);
	}
	.item:hover {
		background: var(--surface);
	}
	.item[aria-current='true'] {
		background: var(--surface-3);
		color: var(--text);
		box-shadow: inset 0 0 0 1px var(--border-strong);
	}
	.words {
		display: flex;
		flex-direction: column;
		gap: 2px;
		flex: 1;
		min-width: 0;
	}
	.words strong {
		font-size: 1rem;
	}
	.note {
		font-size: var(--text-small);
		color: var(--faint);
	}
	.go {
		display: none;
		color: var(--faint);
	}
	.tile {
		flex: none;
		display: grid;
		place-items: center;
		width: var(--tile);
		height: var(--tile);
		border-radius: calc(var(--tile) * 0.28);
		color: var(--tone);
		background: color-mix(in srgb, var(--tone) 16%, var(--surface));
	}
	.pane {
		display: flex;
		flex-direction: column;
		gap: 22px;
		max-width: 760px;
		min-width: 0;
	}
	header {
		display: flex;
		align-items: center;
		gap: 16px;
	}
	header h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.65rem;
		outline: none;
	}
	header .note {
		font-size: 0.95rem;
		color: var(--muted);
	}
	.back {
		display: none;
	}
	/* The section's own card keeps its box but not its title: the header above names it. Its parts
	   (h3) read as group labels. */
	.body > :global(.card > h2:first-child),
	.body > :global(.card > header:first-child h2) {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.body > :global(.card > h2:first-child + .row) {
		border-top: 0;
		padding-top: 0;
	}
	.body > :global(.card > h3:first-of-type) {
		margin-top: 0;
	}
	.body > :global(.card h3) {
		margin: 1.25rem 0 0.5rem;
		font-family: var(--font-body);
		font-size: 0.78rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--pink);
	}
	@media (max-width: 899px) {
		.settings {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
		}
		.list {
			position: static;
			min-height: 0;
			padding: 0;
			gap: 0;
			border: 1px solid var(--border);
			border-radius: var(--radius-card);
			background: var(--surface);
			overflow: hidden;
		}
		.item {
			min-height: 68px;
			padding: 8px 14px;
			border-radius: 0;
		}
		.item + .item {
			border-top: 1px solid var(--surface-3);
		}
		.item.rule {
			margin-top: 0;
			border-top-width: 8px;
		}
		.item.rule::before {
			display: none;
		}
		.item[aria-current='true'] {
			background: transparent;
			box-shadow: none;
			color: var(--text-soft);
		}
		.go {
			display: grid;
		}
		.settings:not(.picked) .pane,
		.settings.picked .list {
			display: none;
		}
		header {
			gap: 10px;
		}
		header h2 {
			font-size: 1.35rem;
		}
		header .tile {
			--tile: 40px !important;
		}
		header .note {
			display: none;
		}
		.back {
			display: inline-flex;
			margin-inline-start: -8px;
		}
	}
</style>
