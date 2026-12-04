<script lang="ts">
	// The host's "Controller" card (approved controller mockup, 2026-12-03,
	// https://claude.ai/artifact/1wi56nbKu8B6AE2irjiZCi). Every part can be switched off (Trevor,
	// 2026-12-03). Settings belong to this device, so they are kept in its local storage.
	import { pad } from '#lib/client/pad-nav.svelte.ts';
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
	<h2 id="pad-title"><Gamepad size={22} aria-hidden="true" /> {m.pad_settings_title()}</h2>
	<p class="note" dir="auto">
		{pad.pads.length ? m.pad_settings_found({ count: pad.pads.length, names: found }) : m.pad_settings_none()}
		{#if pad.sourceId}· {pad.sourceId === 'native' ? m.pad_settings_source_native() : m.pad_settings_source_web()}{/if}
	</p>

	<div class="row">
		<div class="text">
			<strong id="pad-enabled">{m.pad_settings_enabled()}</strong>
			<span class="note">{m.pad_settings_enabled_note()}</span>
		</div>
		<button class="switch" role="switch" aria-checked={settings.enabled} aria-labelledby="pad-enabled" onclick={() => set({ enabled: !settings.enabled })}>
			<span></span>
		</button>
	</div>

	{#if settings.enabled}
		<div class="choice">
			<span class="label" id="pad-glyphs">{m.pad_settings_glyphs()}</span>
			<div class="options" role="group" aria-labelledby="pad-glyphs">
				{#each GLYPHS as option (option.value)}
					<button class="option" class:selected={settings.glyphs === option.value} aria-pressed={settings.glyphs === option.value} onclick={() => set({ glyphs: option.value })}>
						{option.label()}
					</button>
				{/each}
			</div>
		</div>

		<div class="choice">
			<span class="label" id="pad-confirm">{m.pad_settings_confirm()}</span>
			<div class="options" role="group" aria-labelledby="pad-confirm">
				{#each CONFIRM as option (option.value)}
					<button class="option" class:selected={settings.confirm === option.value} aria-pressed={settings.confirm === option.value} onclick={() => set({ confirm: option.value })}>
						{option.label()}
					</button>
				{/each}
			</div>
		</div>

		{#each SWITCHES as item (item.key)}
			<div class="row">
				<div class="text">
					<strong id="pad-{item.key}">{item.title()}</strong>
					<span class="note">{item.note()}</span>
				</div>
				<button class="switch" role="switch" aria-checked={settings[item.key]} aria-labelledby="pad-{item.key}" onclick={() => set({ [item.key]: !settings[item.key] })}>
					<span></span>
				</button>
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
	h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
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
		font-size: 0.9rem;
	}
	.choice {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.label {
		font-weight: 700;
		color: var(--text-soft);
		font-size: 0.9rem;
	}
	.options {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(8rem, 1fr));
		gap: 0.4rem;
	}
	.option {
		min-height: var(--tap);
		padding: 0.4rem 0.6rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--surface-2);
	}
	.option.selected {
		border: 2px solid var(--accent);
		background: var(--accent-soft);
	}
	.switch {
		flex: none;
		position: relative;
		width: 56px;
		height: 32px;
		min-height: var(--tap);
		border: none;
		background: transparent;
		padding: 0;
	}
	.switch::before {
		content: '';
		position: absolute;
		inset: 6px 0;
		border-radius: 16px;
		background: var(--surface-3);
		border: 1px solid var(--border-strong);
	}
	.switch span {
		position: absolute;
		top: 50%;
		inset-inline-start: 4px;
		width: 24px;
		height: 24px;
		margin-top: -12px;
		border-radius: 50%;
		background: var(--faint);
		transition: inset-inline-start 0.15s;
	}
	.switch[aria-checked='true']::before {
		background: var(--accent);
		border-color: var(--accent);
	}
	.switch[aria-checked='true'] span {
		inset-inline-start: 28px;
		background: var(--accent-ink);
	}
</style>
