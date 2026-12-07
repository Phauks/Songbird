<script lang="ts">
	// A panel over the screen, with a title and a close button at the top. It opens when shown
	// and closes on the close button, Escape, or a tap outside it. Each screen width gets its own
	// shape (Trevor, 2026-12-07: sheets "should better reflect the monitor it is on"):
	// - under 640px it slides up from the bottom edge, as a phone's sheets do;
	// - from 640px it is a box in the middle of the screen with rounded corners all round, as
	//   wide as `size` says: `narrow` for a short form or list, `wide` for more, `large` for two
	//   columns such as a video beside a list. `place="side"` puts it at the right edge instead,
	//   full height, for details read beside the page.
	// The width matches kit/Menu.svelte, which turns into a bottom panel at the same point.
	// Background dimming is `--scrim` in tokens.css.
	import type { Snippet } from 'svelte';
	import { X } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		title,
		onclose,
		size = 'narrow',
		place = 'middle',
		children
	}: {
		title: string;
		onclose: () => void;
		size?: 'narrow' | 'wide' | 'large';
		/** On screens 640px and wider: in the middle, or at the right edge. */
		place?: 'middle' | 'side';
		children: Snippet;
	} = $props();

	const id = $props.id();
	let dialog: HTMLDialogElement;
	$effect(() => {
		dialog.showModal();
		return () => dialog.close();
	});
</script>

<dialog
	bind:this={dialog}
	class="sheet {size} {place}"
	aria-labelledby={id}
	oncancel={onclose}
	onclick={(event) => event.target === dialog && onclose()}
>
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
		max-height: calc(100dvh - 48px);
		overflow-y: auto;
		padding: 18px 18px calc(24px + env(safe-area-inset-bottom, 0px));
		border: none;
		border-top: 1px solid var(--border-strong);
		border-radius: 22px 22px 0 0;
		background: var(--surface);
		color: var(--text);
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.sheet::backdrop {
		background: var(--scrim);
	}
	.wide,
	.large {
		gap: 14px;
	}
	@media (min-width: 640px) {
		.sheet {
			margin: auto;
			padding: 22px 24px 24px;
			border: 1px solid var(--border-strong);
			border-radius: 22px;
		}
		.narrow {
			max-width: 460px;
		}
		.wide,
		.large {
			max-width: 680px;
		}
		.side {
			margin: 0 0 0 auto;
			height: 100dvh;
			max-height: 100dvh;
			max-width: 440px;
			border-width: 0 0 0 1px;
			border-radius: 0;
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
		gap: 12px;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 22px;
	}
</style>
