<script lang="ts">
	// The controller's buttons and what each one does, in the Controller card (Trevor, 2026-12-04:
	// "for controller button pictures, show what buttons would be used"). The left half of the
	// controller is on the left and the right half on the right, top to bottom; buttons Songbird
	// leaves alone are dimmed in one row underneath. Pictures follow the "Button pictures" choice,
	// so with "Match my controller" they match the controller in use, and the bottom and right
	// buttons swap with "Select button".
	import { pad } from '#lib/client/pad-nav.svelte.ts';
	import { padLayout, type PadLayoutRow } from '#lib/core/controller/pad.ts';
	import { m } from '#lib/paraglide/messages.js';
	import PadGlyph from './PadGlyph.svelte';

	const layout = $derived(padLayout(pad.settings));
	/** Parts Songbird leaves alone go in one dimmed row under the controller, not among the used ones. */
	const unused = $derived([...layout.left, ...layout.right].filter((row) => !row.action));

	function label(action: PadLayoutRow['action']): string {
		switch (action) {
			case 'move':
				return m.pad_layout_move();
			case 'select':
				return m.pad_layout_select();
			case 'back':
				return m.pad_layout_back();
			case 'extra':
				return m.pad_layout_extra();
			case 'grab':
				return m.pad_layout_grab();
			case 'previousSection':
				return m.pad_layout_previous();
			case 'nextSection':
				return m.pad_layout_next();
			case 'scrollUp':
				return m.pad_layout_scroll_up();
			case 'scrollDown':
				return m.pad_layout_scroll_down();
			case 'pause':
				return m.pad_layout_pause();
			case 'help':
				return m.pad_layout_help();
			default:
				return m.pad_layout_unused();
		}
	}
</script>

{#snippet side(rows: PadLayoutRow[], end: boolean)}
	<ul class="side" class:end>
		{#each rows.filter((row) => row.action) as row (row.part)}
			<li class="row">
				<PadGlyph part={row.part} />
				<span class="does">{label(row.action)}</span>
			</li>
		{/each}
	</ul>
{/snippet}

<div class="layout">
	<span class="title" id="pad-layout-title">{m.pad_layout_title()}</span>
	<div class="body" role="group" aria-labelledby="pad-layout-title" aria-describedby="pad-layout-note">
		{@render side(layout.left, false)}
		{@render side(layout.right, true)}
		{#if unused.length}
			<div class="unused">
				<span class="does">{m.pad_layout_unused()}</span>
				{#each unused as row (row.part)}<PadGlyph part={row.part} />{/each}
			</div>
		{/if}
	</div>
	<p class="note" id="pad-layout-note">{m.pad_layout_note()}</p>
</div>

<style>
	.layout {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
		container-type: inline-size;
	}
	.title {
		font-weight: 700;
		color: var(--text-soft);
		font-size: var(--text-note);
	}
	/* Shaped like the controller: one rounded body, a half on each side. */
	.body {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.25rem 1.5rem;
		padding: 0.9rem 1.1rem;
		border: 1px solid var(--border);
		border-radius: 2.5rem;
		background: var(--surface-2);
	}
	.side {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: 36px;
		color: var(--text);
		font-size: var(--text-note);
	}
	/* The right half mirrors the left, so each picture sits near its own side. */
	.end .row {
		flex-direction: row-reverse;
		text-align: end;
	}
	.unused {
		grid-column: 1 / -1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 0.4rem 0.6rem;
		margin-top: 0.4rem;
		padding-top: 0.7rem;
		border-top: 1px solid var(--border);
		opacity: 0.5;
		font-size: var(--text-small);
		color: var(--muted);
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	/* Narrow cards: one list, pictures first. */
	@container (max-width: 26rem) {
		.body {
			grid-template-columns: 1fr;
			border-radius: var(--radius);
		}
		.end .row {
			flex-direction: row;
			text-align: start;
		}
	}
</style>
