<script lang="ts">
	// Songbird's controller keyboard (approved controller mockup, 2026-12-03). It opens when a text
	// box is selected with a controller and types into that box, so the box's own `typing()`
	// handling (docs/languages.md) still runs. Latin letters only for now; any real keyboard or
	// input method keeps working alongside it. Switchable in the Controller card.
	import { onDestroy, tick, untrack } from 'svelte';
	import { KEYBOARD_ROWS } from '#lib/core/controller/pad.ts';
	import { pad, type TextBox } from '#lib/client/pad-nav.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { ArrowBigUp, Check, Delete, X } from '#lib/ui/icons.ts';

	let sheet = $state<HTMLElement | null>(null);
	let capitals = $state(false);
	let text = $state('');
	const target = $derived(pad.typingInto);

	function put(box: TextBox, value: string, data: string | null) {
		box.value = value;
		text = value;
		box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: data === null ? 'deleteContentBackward' : 'insertText', data }));
	}

	function type(key: string) {
		if (!target) return;
		const letter = capitals ? key.toLocaleUpperCase() : key;
		put(target, target.value + letter, letter);
		capitals = false;
	}

	function erase() {
		if (!target || target.value === '') return;
		// Remove the last whole character, so an emoji or accented letter goes in one press.
		const letters = [...new Intl.Segmenter().segment(target.value)];
		put(target, letters.slice(0, -1).map((part) => part.segment).join(''), null);
	}

	function close() {
		const box = target;
		pad.typingInto = null;
		box?.focus({ preventScroll: true });
		pad.focusTick++;
	}

	function done() {
		const box = target;
		close();
		box?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
	}

	let removeLayer: (() => void) | null = null;
	$effect(() => {
		const box = target;
		if (!box || !sheet) return;
		// Only a new target or sheet re-runs this; adding the layer must not.
		untrack(() => (text = box.value));
		removeLayer = untrack(() => pad.layer({
			root: sheet,
			handlers: { back: erase, extra: () => type(' '), pause: done, help: close, grab: () => (capitals = !capitals) },
			hints: () => [
				{ action: 'select', label: m.pad_hint_type() },
				{ action: 'back', label: m.pad_hint_delete() },
				{ action: 'extra', label: m.pad_hint_space() },
				{ action: 'pause', label: m.pad_hint_done() },
				{ action: 'help', label: m.common_close() }
			]
		}));
		void tick().then(() => sheet?.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true }));
		return () => {
			removeLayer?.();
			removeLayer = null;
		};
	});
	onDestroy(() => removeLayer?.());
</script>

{#if target}
	<div class="sheet" bind:this={sheet} role="dialog" aria-label={m.pad_keyboard_label()}>
		<div class="field" dir="auto">{text}<span class="caret"></span></div>
		<div class="keys">
			{#each KEYBOARD_ROWS as row, r (r)}
				{#each row as key, k (key)}
					<button class="key" data-first={r === 1 && k === 0 ? '' : undefined} onclick={() => type(key)}>{capitals ? key.toLocaleUpperCase() : key}</button>
				{/each}
			{/each}
			<button class="key wide" class:on={capitals} aria-pressed={capitals} aria-label={m.pad_keyboard_shift()} onclick={() => (capitals = !capitals)}>
				<ArrowBigUp size={20} aria-hidden="true" />
			</button>
			<button class="key space" onclick={() => type(' ')}>{m.pad_keyboard_space()}</button>
			<button class="key wide" aria-label={m.pad_keyboard_delete()} onclick={erase}><Delete size={20} aria-hidden="true" /></button>
			<button class="key wide" aria-label={m.pad_keyboard_close()} onclick={close}><X size={20} aria-hidden="true" /></button>
			<button class="key wide done" onclick={done}><Check size={20} aria-hidden="true" />{m.pad_keyboard_done()}</button>
		</div>
	</div>
{/if}

<style>
	.sheet {
		position: fixed;
		inset-inline: 0;
		bottom: 0;
		z-index: 55;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		max-width: 760px;
		margin: 0 auto;
		/* Room for the hint bar underneath. */
		padding: 1rem 1rem 4.2rem;
		background: var(--bg-stage);
		border: 1px solid var(--border);
		border-bottom: none;
		border-radius: 1.1rem 1.1rem 0 0;
		box-shadow: 0 -12px 40px rgb(0 0 0 / 0.45);
	}
	.field {
		min-height: var(--tap);
		display: flex;
		align-items: center;
		padding: 0 0.9rem;
		border: 1px solid var(--blue);
		border-radius: var(--radius);
		background: var(--surface);
		font-size: 1.1rem;
		white-space: pre;
		overflow: hidden;
	}
	.caret {
		width: 2px;
		height: 1.3rem;
		margin-inline-start: 2px;
		background: var(--blue);
		animation: blink 1s steps(1) infinite;
	}
	@keyframes blink {
		50% {
			opacity: 0;
		}
	}
	.keys {
		display: grid;
		grid-template-columns: repeat(10, minmax(0, 1fr));
		gap: 0.35rem;
	}
	.key {
		min-height: var(--tap);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.35rem;
		border-radius: 0.6rem;
		border: 1px solid var(--border);
		background: var(--surface-2);
		font: 600 1.05rem var(--font-display);
	}
	.key.wide {
		grid-column: span 1;
	}
	.key.space {
		grid-column: span 4;
	}
	.key.done {
		grid-column: span 3;
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-ink);
	}
	.key.on {
		border-color: var(--accent);
		background: var(--accent-soft);
	}
</style>
