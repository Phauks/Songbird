<script lang="ts">
	// The phone's language sheet, from the approved language picker mockup (2026-12-04): "Same as
	// this phone" first, then each language in its own name with this screen's name for it under.
	import { Check, X } from '#lib/ui/icons.ts';
	import {
		changeLanguage,
		chosenLanguage,
		deviceLanguage,
		followDevice,
		language,
		localName,
		locales,
		nativeName,
		type Locale
	} from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { onclose }: { onclose: () => void } = $props();

	let dialog: HTMLDialogElement;
	$effect(() => {
		dialog.showModal();
		return () => dialog.close();
	});

	function pick(locale: Locale | null) {
		if (locale) changeLanguage(locale);
		else followDevice();
		onclose();
	}
</script>

<dialog bind:this={dialog} class="sheet" aria-labelledby="language-title" oncancel={onclose} onclick={(event) => event.target === dialog && onclose()}>
	<div class="top">
		<h1 id="language-title">{m.phone_language_title()}</h1>
		<button class="btn ghost icon" aria-label={m.common_close()} onclick={onclose}><X size={18} aria-hidden="true" /></button>
	</div>
	<p>{m.phone_language_note()}</p>
	<ul>
		<li>
			<button class="choice" class:on={chosenLanguage() === null} aria-pressed={chosenLanguage() === null} onclick={() => pick(null)}>
				<span class="names">
					<strong>{m.phone_language_same()}</strong>
					<span class="sub">{m.phone_language_same_now({ language: nativeName(deviceLanguage()) })}</span>
				</span>
				{#if chosenLanguage() === null}<Check size={20} aria-hidden="true" />{/if}
			</button>
		</li>
		{#each locales as code (code)}
			<li>
				<button class="choice" class:on={chosenLanguage() === code} aria-pressed={chosenLanguage() === code} lang={code} onclick={() => pick(code)}>
					<span class="names">
						<strong>{nativeName(code)}</strong>
						<span class="sub" lang={language()}>{localName(code)}</span>
					</span>
					{#if chosenLanguage() === code}<Check size={20} aria-hidden="true" />{/if}
				</button>
			</li>
		{/each}
	</ul>
</dialog>

<style>
	.sheet {
		margin: auto 0 0;
		width: 100%;
		max-width: 100%;
		max-height: calc(100dvh - 96px);
		padding: 18px 18px 24px;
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
		background: rgba(8, 4, 16, 0.55);
	}
	@media (min-width: 560px) {
		.sheet {
			max-width: 520px;
			margin-inline: auto;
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
	p {
		margin: 0;
		font-size: 14px;
		color: var(--muted);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
		overflow-y: auto;
	}
	.choice {
		width: 100%;
		min-height: 52px;
		padding: 6px 14px;
		border-radius: 14px;
		border: 1px solid var(--border);
		background: transparent;
		display: flex;
		align-items: center;
		gap: 12px;
		text-align: start;
	}
	.choice.on {
		border: 2px solid var(--accent);
		background: var(--accent-soft);
		min-height: 56px;
	}
	.names {
		flex: 1;
		display: flex;
		flex-direction: column;
	}
	strong {
		font-size: 16px;
	}
	.sub {
		font-size: 13px;
		color: var(--muted);
	}
	.on .sub {
		color: var(--pink-soft);
	}
</style>
