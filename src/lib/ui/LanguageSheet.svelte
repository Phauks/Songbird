<script lang="ts">
	// The phone's language sheet, from the approved language picker mockup (2026-12-04): "Same as
	// this phone" first, then each language in its own name with this screen's name for it under.
	import Sheet from '#lib/ui/kit/Sheet.svelte';
	import { Check } from '#lib/ui/icons.ts';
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


	function pick(locale: Locale | null) {
		if (locale) changeLanguage(locale);
		else followDevice();
		onclose();
	}
</script>

<Sheet title={m.phone_language_title()} {onclose}>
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
</Sheet>

<style>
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
