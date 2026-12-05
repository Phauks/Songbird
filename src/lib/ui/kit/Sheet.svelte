<script lang="ts">
	// A panel that slides up over the screen, with a title and a close button at the top.
	// It opens when shown and closes on the close button, Escape, or a tap outside it.
	// On wide screens it sits at the bottom, centered (`size="narrow"`), or in the middle
	// with rounded corners all round (`size="wide"`, or `size="large"` for two columns such as
	// a video beside a list). Background dimming is `--scrim` in tokens.css.
	import type { Snippet } from 'svelte';
	import { X } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		title,
		onclose,
		size = 'narrow',
		children
	}: {
		title: string;
		onclose: () => void;
		size?: 'narrow' | 'wide' | 'large';
		children: Snippet;
	} = $props();

	const id = $props.id();
	let dialog: HTMLDialogElement;
	$effect(() => {
		dialog.showModal();
		return () => dialog.close();
	});
</script>

<dialog bind:this={dialog} class="sheet {size}" aria-labelledby={id} oncancel={onclose} onclick={(event) => event.target === dialog && onclose()}>
	<div class="top">
		<h1 {id}>{title}</h1>
		<button class="btn ghost icon" aria-label={m.common_close()} onclick={onclose}><X size={18} aria-hidden="true" /></button>
	</div>
	{@render children()}
</dialog>

<style>
	.sheet {
		margin: auto 0 0;
		width: 100%;
		max-width: 100%;
		padding: 18px 18px 24px;
		border: none;
		border-top: 1px solid var(--border-strong);
		border-radius: 22px 22px 0 0;
		background: var(--surface);
		color: var(--text);
		display: flex;
		flex-direction: column;
	}
	.sheet::backdrop {
		background: var(--scrim);
	}
	.narrow {
		max-height: calc(100dvh - 96px);
		gap: 12px;
	}
	.wide,
	.large {
		max-height: calc(100dvh - 48px);
		gap: 14px;
		overflow-y: auto;
	}
	@media (min-width: 560px) {
		.narrow {
			max-width: 520px;
			margin-inline: auto;
		}
	}
	@media (min-width: 720px) {
		.wide,
		.large {
			max-width: 680px;
			margin: auto;
			border: 1px solid var(--border-strong);
			border-radius: 22px;
		}
	}
	@media (min-width: 1000px) {
		.large {
			max-width: 980px;
		}
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 22px;
	}
</style>
