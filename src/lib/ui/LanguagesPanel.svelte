<script lang="ts">
	// Admin's "Languages" card, from the approved language picker mockup (2026-12-04): this host
	// screen's language and the TV's. Guests always start in their own device's language (Trevor, 2026-12-04).
	import { Globe } from '#lib/ui/icons.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Field from '#lib/ui/kit/Field.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import {
		changeLanguage,
		chosenLanguage,
		followDevice,
		locales,
		nativeName,
		toLocaleOrNull
	} from '#lib/client/language.svelte.ts';
	import type { LanguageSettings } from '#lib/core/languages/languages.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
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
</script>

<section class="card languages" aria-labelledby="languages-title">
	<CardTitle id="languages-title" icon={Globe}>{m.admin_languages_title()}</CardTitle>

	<Field label={m.admin_languages_host()}>
		<select value={chosenLanguage() ?? ''} onchange={(event) => pickHost(event.currentTarget.value)}>
			<option value="">{m.language_device_default()}</option>
			{#each locales as code (code)}<option value={code} lang={code}>{nativeName(code)}</option>{/each}
		</select>
	</Field>

	<Field label={m.admin_languages_stage()}>
		<select value={settings.stage ?? ''} onchange={(event) => send({ stage: event.currentTarget.value || null })}>
			<option value="">{m.admin_languages_stage_same()}</option>
			{#each locales as code (code)}<option value={code} lang={code}>{nativeName(code)}</option>{/each}
		</select>
		<span class="note">{m.admin_languages_stage_note()}</span>
	</Field>
</section>

<style>
	.languages {
		display: flex;
		flex-direction: column;
		gap: 1.1rem;
	}
	.note {
		color: var(--muted);
		font-size: var(--text-note);
		line-height: 1.35;
	}
</style>
