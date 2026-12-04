<script lang="ts">
	// Admin's "Languages" card, from the approved language picker mockup (2026-12-04): this host
	// screen's language, the TV's, and what new phones start in.
	import { Globe } from '#lib/ui/icons.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import {
		changeLanguage,
		chosenLanguage,
		deviceLanguage,
		followDevice,
		locales,
		nativeName,
		toLocaleOrNull
	} from '#lib/client/language.svelte.ts';
	import type { LanguageSettings, PhoneLanguage } from '#lib/core/languages.ts';
	import type { RoomState } from '#lib/core/queue.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const settings = $derived(live.languages);

	function send(languages: Partial<LanguageSettings>) {
		room?.send({ type: 'languages', languages });
	}

	// The TV follows this screen when it is set to "Same as this host screen", so the room learns
	// this screen's pick. Once per connection is enough to catch a pick made while it was closed.
	let synced = false;
	$effect(() => {
		if (synced || !room) return;
		synced = true;
		if (settings.host !== chosenLanguage()) send({ host: chosenLanguage() });
	});

	function pickHost(value: string) {
		const locale = toLocaleOrNull(value);
		if (locale) changeLanguage(locale);
		else followDevice();
		send({ host: locale });
	}

	const PHONES: [PhoneLanguage, () => string, () => string][] = [
		['own', m.admin_languages_phones_own, m.admin_languages_phones_own_note],
		['stage', m.admin_languages_phones_stage, m.admin_languages_phones_stage_note]
	];
</script>

<section class="card languages" aria-labelledby="languages-title">
	<h2 id="languages-title"><Globe size={22} aria-hidden="true" /> {m.admin_languages_title()}</h2>

	<label class="field">
		<span class="label">{m.admin_languages_host()}</span>
		<select value={chosenLanguage() ?? ''} onchange={(event) => pickHost(event.currentTarget.value)}>
			<option value="">{m.admin_languages_host_same({ language: nativeName(deviceLanguage()) })}</option>
			{#each locales as code (code)}<option value={code} lang={code}>{nativeName(code)}</option>{/each}
		</select>
	</label>

	<label class="field">
		<span class="label">{m.admin_languages_stage()}</span>
		<select value={settings.stage ?? ''} onchange={(event) => send({ stage: event.currentTarget.value || null })}>
			<option value="">{m.admin_languages_stage_same()}</option>
			{#each locales as code (code)}<option value={code} lang={code}>{nativeName(code)}</option>{/each}
		</select>
		<span class="note">{m.admin_languages_stage_note()}</span>
	</label>

	<fieldset>
		<legend class="label">{m.admin_languages_phones()}</legend>
		{#each PHONES as [value, label, note] (value)}
			<label class="choice" class:on={settings.phones === value}>
				<input type="radio" name="phone-language" {value} checked={settings.phones === value} onchange={() => send({ phones: value })} />
				<span class="names"><strong>{label()}</strong><span class="note">{note()}</span></span>
			</label>
		{/each}
	</fieldset>

	<p class="note">{m.admin_languages_footer()}</p>
</section>

<style>
	.languages {
		display: flex;
		flex-direction: column;
		gap: 1.1rem;
	}
	h2 {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-title);
	}
	h2 :global(svg) {
		color: var(--pink);
	}
	.label {
		font-weight: 700;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	.field select {
		min-height: var(--tap);
	}
	.note {
		color: var(--muted);
		font-size: var(--text-small);
		line-height: 1.35;
	}
	p.note {
		margin: 0;
	}
	fieldset {
		margin: 0;
		padding: 0;
		border: none;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	legend {
		margin-bottom: 0.5rem;
	}
	.choice {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-height: 52px;
		padding: 6px 14px;
		border-radius: 14px;
		border: 1px solid var(--border);
	}
	.choice.on {
		border: 2px solid var(--accent);
		background: var(--accent-soft);
	}
	.choice input {
		width: 20px;
		height: 20px;
		accent-color: var(--accent);
		flex: none;
	}
	.names {
		display: flex;
		flex-direction: column;
	}
	.on .note {
		color: var(--pink-soft);
	}
</style>
