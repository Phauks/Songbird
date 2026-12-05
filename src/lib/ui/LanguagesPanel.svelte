<script lang="ts">
	// Admin's "Languages" card, from the approved language picker mockup (2026-12-04): this host
	// screen's language and the TV's. Guests always start in their own device's language (Trevor, 2026-12-04).
	import { Globe } from '#lib/ui/icons.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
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

	function pickHost(value: string) {
		const locale = toLocaleOrNull(value);
		if (locale) changeLanguage(locale);
		else followDevice();
		send({ host: locale });
	}
</script>

<section class="card languages" aria-labelledby="languages-title">
	<CardTitle id="languages-title" icon={Globe}>{m.admin_languages_title()}</CardTitle>

	<SettingGroup>
		<SettingRow title={m.admin_languages_host()}>
			{#snippet children(id)}
				<select aria-labelledby={id} value={chosenLanguage() ?? ''} onchange={(event) => pickHost(event.currentTarget.value)}>
					<option value="">{m.language_device_default()}</option>
					{#each locales as code (code)}<option value={code} lang={code}>{nativeName(code)}</option>{/each}
				</select>
			{/snippet}
		</SettingRow>
		<SettingRow title={m.admin_languages_stage()} note={m.admin_languages_stage_note()}>
			{#snippet children(id)}
				<select aria-labelledby={id} value={settings.stage ?? ''} onchange={(event) => send({ stage: event.currentTarget.value || null })}>
					<option value="">{m.language_device_default()}</option>
					{#each locales as code (code)}<option value={code} lang={code}>{nativeName(code)}</option>{/each}
				</select>
			{/snippet}
		</SettingRow>
	</SettingGroup>
</section>
