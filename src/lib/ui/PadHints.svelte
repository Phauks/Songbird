<script lang="ts">
	// The button hint bar along the bottom, shown while a controller is in use (approved controller
	// mockup, 2026-12-03). It can be switched off in the Controller card.
	import { pad, type PadHint } from '#lib/client/pad-nav.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import PadGlyph from './PadGlyph.svelte';

	const hints = $derived.by((): PadHint[] => {
		if (pad.grab) {
			return [
				{ action: 'move', label: m.pad_hint_move() },
				{ action: 'grab', label: m.pad_hint_drop() },
				{ action: 'back', label: m.pad_hint_cancel() }
			];
		}
		const own = pad.hints();
		const base: PadHint[] = own.length
			? own
			: [
					{ action: 'select', label: m.pad_hint_select() },
					{ action: 'back', label: m.pad_hint_back() },
					{ action: 'nextSection', label: m.pad_hint_sections() }
				];
		return pad.focusTakesSideways ? [{ action: 'move', label: m.pad_hint_change() }, ...base] : base;
	});
	const shown = $derived(pad.active && pad.settings.enabled && pad.settings.hints && hints.length > 0);
</script>

{#if shown}
	<div class="hints" role="note" aria-label={m.pad_hints_label()}>
		{#each hints as hint (hint.action + hint.label)}
			<span class="hint"><PadGlyph action={hint.action} />{hint.label}</span>
		{/each}
	</div>
{/if}

<style>
	.hints {
		position: fixed;
		inset-inline: 0;
		bottom: 0;
		z-index: 60;
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.4rem 1.4rem;
		padding: 0.6rem 1rem calc(0.6rem + env(safe-area-inset-bottom, 0px));
		background: color-mix(in srgb, var(--surface-3) 94%, transparent);
		border-top: 1px solid var(--border);
		color: var(--text-soft);
		font-size: 0.95rem;
		pointer-events: none;
	}
	.hint {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		white-space: nowrap;
	}
</style>
