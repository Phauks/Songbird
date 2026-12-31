<script lang="ts">
	// The phone's language list (Trevor, 2026-12-04): a plain dropdown behind the globe in the
	// header, not a sheet. "Device default" first, then each language once, in its own name. No
	// flags: a flag stands for a country, not a language (W3C Best Practice 16,
	// https://www.w3.org/International/geo/html-tech/tech-lang.html).
	// The real select covers the globe, so a tap opens the phone's own list.
	import { ChevronDown, Globe } from '#lib/ui/icons.ts';
	import { changeLanguage, chosenLanguage, followDevice, locales, nativeName, toLocaleOrNull } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	/** row: a full-width row with the language's name, for the foot of a side menu (GuestMenu.svelte). */
	let { row = false }: { row?: boolean } = $props();
	const chosen = $derived(chosenLanguage());

	function pick(value: string) {
		const locale = toLocaleOrNull(value);
		if (locale) changeLanguage(locale);
		else followDevice();
	}
</script>

<span class="picker" class:row>
	<Globe size={row ? 22 : 20} aria-hidden="true" />
	{#if row}<span class="name">{chosen ? nativeName(chosen) : m.language_device_default()}</span>{/if}
	<ChevronDown size={row ? 18 : 14} aria-hidden="true" />
	<select aria-label={m.phone_language_button()} value={chosen ?? ''} onchange={(event) => pick(event.currentTarget.value)}>
		<option value="">{m.language_device_default()}</option>
		{#each locales as code (code)}<option value={code} lang={code}>{nativeName(code)}</option>{/each}
	</select>
</span>

<style>
	.picker {
		position: relative;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 2px;
		min-width: var(--tap);
		min-height: var(--tap);
		padding: 0 8px;
		border-radius: var(--radius);
		/* A line drawn inside, not a border, so the pick list under it is a full tap size. */
		box-shadow: inset 0 0 0 1px var(--border);
		color: var(--text);
		/* The select's own words are wider than the globe; unclipped, they made the page wider than a small screen. */
		overflow: hidden;
	}
	/* In a side menu: a row like the places above it (RailPlace.svelte). */
	.picker.row {
		justify-content: flex-start;
		gap: 12px;
		width: 100%;
		box-sizing: border-box;
		min-height: 48px;
		padding: 0 14px;
		box-shadow: none;
		color: var(--muted);
	}
	.picker.row:hover {
		background: var(--surface-2);
	}
	.picker.row :global(svg:last-of-type) {
		color: var(--pink);
	}
	.name {
		flex: 1;
	}
	.picker:focus-within {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	/* Invisible, but it takes the tap, so the phone shows its own list. 16px text stops iPhones zooming in. */
	select {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		min-height: 0;
		opacity: 0;
		font-size: 16px;
		cursor: pointer;
	}
</style>
