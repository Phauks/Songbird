<script lang="ts">
	// Admin's "Lyrics and reading" card, from the approved mockup (2026-12-03): presets, font,
	// size, lines, position, highlight, colours, backdrop, motion and romanization.
	import Type from '@lucide/svelte/icons/type';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { READING_PRESETS, type ReadingPreset } from '#lib/core/look.ts';
	import type { DisplaySettings, RoomState } from '#lib/core/queue.ts';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const d = $derived(live.display);

	function set(display: Partial<DisplaySettings>) {
		room?.send({ type: 'display', display });
	}

	const PRESETS: [ReadingPreset, string][] = [
		['standard', 'Standard'],
		['easy', 'Easy reading'],
		['party', 'Party'],
		['lowPower', 'Low power']
	];

	type Group = { key: keyof DisplaySettings; label: string; note: string; options: [string | number, string][] };
	const GROUPS: Group[] = [
		{
			key: 'size',
			label: 'Text size',
			note: 'Giant fits about 18 letters a line on the TV.',
			options: [
				['medium', 'Medium'],
				['large', 'Large'],
				['huge', 'Huge'],
				['giant', 'Giant']
			]
		},
		{
			key: 'lines',
			label: 'Lines on screen',
			note: 'Fewer lines leave room for bigger text.',
			options: [
				[1, 'Current only'],
				[2, 'Current and next'],
				[3, 'Three lines']
			]
		},
		{
			key: 'position',
			label: 'Where the lyrics sit',
			note: 'Lower third keeps a music video clear.',
			options: [
				['middle', 'Middle'],
				['lower', 'Lower third'],
				['top', 'Top']
			]
		},
		{
			key: 'highlight',
			label: 'Highlight',
			note: 'Underline works without telling colours apart.',
			options: [
				['wipe', 'Colour wipe'],
				['word', 'Word by word'],
				['ball', 'Bouncing ball'],
				['underline', 'Underline']
			]
		},
		{
			key: 'colors',
			label: 'Colours',
			note: 'Colorblind-safe uses blue and orange (the Okabe and Ito palette), for the lyrics, singers and notes lane.',
			options: [
				['songbird', 'Songbird'],
				['colorblind', 'Colorblind-safe'],
				['contrast', 'High contrast'],
				['custom', 'Custom']
			]
		},
		{
			key: 'backdrop',
			label: 'Backdrop behind lyrics',
			note: 'Solid puts the words on black, best over busy visuals.',
			options: [
				['none', 'None'],
				['soft', 'Soft'],
				['solid', 'Solid']
			]
		},
		{
			key: 'motion',
			label: 'Motion',
			note: 'Reduce motion: words light up whole instead of wiping, and visuals hold still.',
			options: [
				['system', 'Follow the laptop'],
				['reduce', 'Reduce motion'],
				['full', 'Full motion']
			]
		},
		{
			key: 'romanization',
			label: 'Romanization',
			note: 'For Japanese, Korean, Chinese, Russian, Greek and other non-Latin lyrics, once songs are prepared with it.',
			options: [
				['off', 'Off'],
				['under', 'Under the lyrics'],
				['instead', 'Instead of the lyrics']
			]
		}
	];

	/** Which preset the current settings match, if any. */
	const matching = $derived(
		PRESETS.find(([id]) => Object.entries(READING_PRESETS[id]).every(([key, value]) => d[key as keyof DisplaySettings] === value))?.[0] ?? null
	);
</script>

<section class="card reading" aria-labelledby="reading-title">
	<h2 id="reading-title"><Type size={22} aria-hidden="true" /> Lyrics and reading</h2>

	<div class="block">
		<span class="label">Quick presets</span>
		<div class="group" role="group" aria-label="Quick presets">
			{#each PRESETS as [id, label] (id)}
				<button class="btn ghost" class:selected={matching === id} aria-pressed={matching === id} onclick={() => set({ ...READING_PRESETS[id] })}>{label}</button>
			{/each}
		</div>
		<span class="note">A preset sets several options at once. Change any of them after.</span>
	</div>

	<label class="field">
		<span>Font</span>
		<select value={d.font} onchange={(event) => set({ font: event.currentTarget.value as DisplaySettings['font'] })}>
			<option>Space Grotesk</option>
			<option>Atkinson Hyperlegible</option>
			<option>Lexend</option>
		</select>
	</label>

	<div class="groups">
		{#each GROUPS as group (group.key)}
			<div class="block" role="group" aria-label={group.label}>
				<span class="label">{group.label}</span>
				<div class="group">
					{#each group.options as [value, label] (value)}
						<button
							class="btn ghost"
							class:selected={d[group.key] === value}
							aria-pressed={d[group.key] === value}
							onclick={() => set({ [group.key]: value } as Partial<DisplaySettings>)}>{label}</button
						>
					{/each}
				</div>
				<span class="note">{group.note}</span>
				{#if group.key === 'colors' && d.colors === 'custom'}
					<div class="group">
						<label class="color"
							><input type="color" value={d.customSung} onchange={(event) => set({ customSung: event.currentTarget.value })} /> Sung words</label
						>
						<label class="color"
							><input type="color" value={d.customUnsung} onchange={(event) => set({ customUnsung: event.currentTarget.value })} /> Words to come</label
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
	h2 {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	h2 :global(svg) {
		color: var(--pink);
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
		border-radius: 0.8rem;
	}
	.label {
		font-weight: 700;
	}
	.group {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	.note,
	.field span {
		color: var(--muted);
		font-size: 0.9rem;
		line-height: 1.35;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.field select {
		min-height: var(--tap);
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
