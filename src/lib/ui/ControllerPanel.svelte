<script lang="ts">
	// The host's "Controller" card (approved controller mockup, 2026-12-03,
	// https://claude.ai/artifact/1wi56nbKu8B6AE2irjiZCi). Every part can be switched off (Trevor,
	// 2026-12-03). Settings belong to this device, so they are kept in its local storage.
	import { pad } from '#lib/client/pad-nav.svelte.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Switch from '#lib/ui/kit/Switch.svelte';
	import type { ConfirmButton, GlyphChoice, PadSettings } from '#lib/core/pad.ts';
	import { m } from '#lib/paraglide/messages.js';
	import { Gamepad } from '#lib/ui/icons.ts';

	const GLYPHS: { value: GlyphChoice; label: () => string }[] = [
		{ value: 'auto', label: m.pad_glyphs_auto },
		{ value: 'xbox', label: m.pad_glyphs_xbox },
		{ value: 'playstation', label: m.pad_glyphs_playstation },
		{ value: 'switch', label: m.pad_glyphs_switch },
		{ value: 'steamdeck', label: m.pad_glyphs_steamdeck },
		{ value: 'words', label: m.pad_glyphs_words }
	];
	const CONFIRM: { value: ConfirmButton; label: () => string }[] = [
		{ value: 'south', label: m.pad_confirm_south },
		{ value: 'east', label: m.pad_confirm_east }
	];
	type Toggle = 'enabled' | 'hints' | 'keyboard' | 'steamKeyboard' | 'rumble';
	const SWITCHES: { key: Toggle; title: () => string; note: () => string }[] = [
		{ key: 'hints', title: m.pad_settings_hints, note: m.pad_settings_hints_note },
		{ key: 'keyboard', title: m.pad_settings_keyboard, note: m.pad_settings_keyboard_note },
		{ key: 'steamKeyboard', title: m.pad_settings_steam, note: m.pad_settings_steam_note },
		{ key: 'rumble', title: m.pad_settings_rumble, note: m.pad_settings_rumble_note }
	];

	const settings = $derived(pad.settings);
	const found = $derived(pad.pads.map((item) => item.name || item.id).join(', '));
	const set = (change: Partial<PadSettings>) => pad.save(change);
</script>

<section class="card controller" aria-labelledby="pad-title">
	<CardTitle id="pad-title" icon={Gamepad}>{m.pad_settings_title()}</CardTitle>
	<p class="note" dir="auto">
		{pad.pads.length ? m.pad_settings_found({ count: pad.pads.length, names: found }) : m.pad_settings_none()}
		{#if pad.sourceId}· {pad.sourceId === 'native' ? m.pad_settings_source_native() : m.pad_settings_source_web()}{/if}
	</p>

	<div class="row">
		<div class="text">
			<strong id="pad-enabled">{m.pad_settings_enabled()}</strong>
			<span class="note">{m.pad_settings_enabled_note()}</span>
		</div>
		<Switch checked={settings.enabled} labelledby="pad-enabled" onclick={() => set({ enabled: !settings.enabled })} />
	</div>

	{#if settings.enabled}
		<Choices
			title={m.pad_settings_glyphs()}
			look="tiles"
			value={settings.glyphs}
			items={GLYPHS.map((option) => ({ value: option.value, label: option.label() }))}
			onpick={(glyphs) => set({ glyphs })}
		/>

		<Choices
			title={m.pad_settings_confirm()}
			look="tiles"
			value={settings.confirm}
			items={CONFIRM.map((option) => ({ value: option.value, label: option.label() }))}
			onpick={(confirm) => set({ confirm })}
		/>

		{#each SWITCHES as item (item.key)}
			<div class="row">
				<div class="text">
					<strong id="pad-{item.key}">{item.title()}</strong>
					<span class="note">{item.note()}</span>
				</div>
				<Switch checked={settings[item.key]} labelledby="pad-{item.key}" onclick={() => set({ [item.key]: !settings[item.key] })} />
			</div>
		{/each}
	{/if}
</section>

<style>
	.controller {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}
	.text {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
