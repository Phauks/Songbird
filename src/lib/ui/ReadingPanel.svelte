<script lang="ts">
	// Admin's "Lyrics and reading" card, from the approved mockup (2026-12-03): presets, font,
	// size, lines, position, highlight, colours, backdrop, motion and romanization.
	import Type from '@lucide/svelte/icons/type';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Field from '#lib/ui/kit/Field.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { READING_PRESETS, type ReadingPreset } from '#lib/core/stage/look.ts';
	import type { DisplaySettings, RoomState } from '#lib/core/room/queue.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const LYRIC_FONTS: readonly DisplaySettings['font'][] = ['Space Grotesk', 'Atkinson Hyperlegible', 'Lexend'];
	// The layout declares these fonts (src/routes/+layout.svelte), but a browser fetches a font only
	// once some text uses it; loading them here lets the list show each one in its own typeface.
	$effect(() => {
		for (const font of LYRIC_FONTS) void document.fonts?.load(`500 16px "${font}"`).catch(() => {});
	});
	const d = $derived(live.display);

	function set(display: Partial<DisplaySettings>) {
		room?.send({ type: 'display', display });
	}

	const PRESETS: [ReadingPreset, () => string][] = [
		['standard', m.reading_preset_standard],
		['easy', m.reading_preset_easy],
		['party', m.reading_preset_party],
		['lowPower', m.reading_preset_low_power]
	];

	type Group = { key: keyof DisplaySettings; label: () => string; note: () => string; options: [string | number, () => string][] };
	const GROUPS: Group[] = [
		{
			key: 'size',
			label: m.reading_size,
			note: m.reading_size_note,
			options: [
				['medium', m.reading_size_medium],
				['large', m.reading_size_large],
				['huge', m.reading_size_huge],
				['giant', m.reading_size_giant]
			]
		},
		{
			key: 'lines',
			label: m.reading_lines,
			note: m.reading_lines_note,
			options: [
				[1, m.reading_lines_1],
				[2, m.reading_lines_2],
				[3, m.reading_lines_3],
				['previous', m.reading_lines_previous]
			]
		},
		{
			key: 'position',
			label: m.reading_position,
			note: m.reading_position_note,
			options: [
				['middle', m.reading_position_middle],
				['lower', m.reading_position_lower],
				['top', m.reading_position_top]
			]
		},
		{
			key: 'highlight',
			label: m.reading_highlight,
			note: m.reading_highlight_note,
			options: [
				['wipe', m.reading_highlight_wipe],
				['word', m.reading_highlight_word],
				['ball', m.reading_highlight_ball],
				['underline', m.reading_highlight_underline]
			]
		},
		{
			key: 'colors',
			label: m.reading_colors,
			note: m.reading_colors_note,
			options: [
				['songbird', m.reading_colors_songbird],
				['colorblind', m.reading_colors_colorblind],
				['contrast', m.reading_colors_contrast],
				['custom', m.reading_colors_custom]
			]
		},
		{
			key: 'backdrop',
			label: m.reading_backdrop,
			note: m.reading_backdrop_note,
			options: [
				['none', m.reading_backdrop_none],
				['soft', m.reading_backdrop_soft],
				['solid', m.reading_backdrop_solid]
			]
		},
		{
			key: 'motion',
			label: m.reading_motion,
			note: m.reading_motion_note,
			options: [
				['system', m.reading_motion_system],
				['reduce', m.reading_motion_reduce],
				['full', m.reading_motion_full]
			]
		},
		{
			key: 'romanization',
			label: m.reading_romanization,
			note: m.reading_romanization_note,
			options: [
				['off', m.reading_romanization_off],
				['under', m.reading_romanization_under],
				['instead', m.reading_romanization_instead]
			]
		}
	];

	/** Which preset the current settings match, if any. */
	const matching = $derived(
		PRESETS.find(([id]) => Object.entries(READING_PRESETS[id]).every(([key, value]) => d[key as keyof DisplaySettings] === value))?.[0] ?? null
	);
</script>

<section class="card reading" aria-labelledby="reading-title">
	<CardTitle id="reading-title" icon={Type}>{m.reading_title()}</CardTitle>

	<div class="block">
		<span class="label">{m.reading_presets()}</span>
		<Choices label={m.reading_presets()} value={matching} items={PRESETS.map(([id, label]) => ({ value: id, label: label() }))} onpick={(id) => set({ ...READING_PRESETS[id] })} />
		<span class="note">{m.reading_presets_note()}</span>
	</div>

	<Field label={m.reading_font()}>
		<!-- Each font shows in its own typeface, and the box in the one picked (Trevor, 2026-12-04). -->
		<select value={d.font} style:font-family={`"${d.font}"`} onchange={(event) => set({ font: event.currentTarget.value as DisplaySettings['font'] })}>
			{#each LYRIC_FONTS as font (font)}
				<option style:font-family={`"${font}"`}>{font}</option>
			{/each}
		</select>
	</Field>

	<div class="groups">
		{#each GROUPS as group (group.key)}
			<div class="block" role="group" aria-label={group.label()}>
				<span class="label">{group.label()}</span>
				<div class="group">
					{#each group.options as [value, label] (value)}
						<button
							class="btn ghost"
							class:selected={d[group.key] === value}
							aria-pressed={d[group.key] === value}
							onclick={() => set({ [group.key]: value } as Partial<DisplaySettings>)}>{label()}</button
						>
					{/each}
				</div>
				<span class="note">{group.note()}</span>
				{#if group.key === 'colors' && d.colors === 'custom'}
					<div class="group">
						<label class="color"
							><input type="color" value={d.customSung} onchange={(event) => set({ customSung: event.currentTarget.value })} /> {m.reading_custom_sung()}</label
						>
						<label class="color"
							><input type="color" value={d.customUnsung} onchange={(event) => set({ customUnsung: event.currentTarget.value })} /> {m.reading_custom_unsung()}</label
						>
					</div>
				{/if}
			</div>
		{/each}
	</div>
</section>

<style>
	.reading {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
	}
	.groups {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
		gap: 0.8rem;
	}
	.block {
		display: flex;
		flex-direction: column;
		gap: 0.45rem;
	}
	.groups .block {
		padding: 0.8rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}
	.label {
		font-weight: 700;
	}
	.group {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.note {
		color: var(--muted);
		font-size: 0.9rem;
		line-height: 1.35;
	}
	.color {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: var(--tap);
	}
	.color input {
		width: var(--tap);
		height: 36px;
		padding: 0;
		border: 1px solid var(--border);
		background: none;
	}
</style>
