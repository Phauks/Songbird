<script lang="ts">
	// Admin's "Stage look" card, from the approved mockup (2026-12-03): what the music video does,
	// the background look, the visualizer and its stems, dimming and quality, and the folder for
	// the pictures look.
	import Monitor from '@lucide/svelte/icons/monitor';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { PICTURE_SECONDS, VISUAL_STEMS, type PictureSeconds, type LookSettings, type Shader, type Visualizer, type VideoMode, type Look, type Quality } from '#lib/core/look.ts';
	import type { DisplaySettings, RoomState } from '#lib/core/queue.ts';
	import { formatPercent } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live, hostKey }: { room: RoomConnection | null; live: RoomState; hostKey: string } = $props();
	const d = $derived(live.display);

	// The pictures folder lives on the room server, not in the room state phones see.
	let folder = $state('');
	let found = $state<number | null>(null);
	let folderProblem = $state<'' | 'missing' | 'not-absolute' | 'failed'>('');
	let saving = $state(false);
	async function pictures(change?: string) {
		if (!hostKey) return;
		saving = change !== undefined;
		try {
			const response = await fetch('/api/pictures', {
				method: change === undefined ? 'GET' : 'POST',
				headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
				body: change === undefined ? undefined : JSON.stringify({ folder: change })
			});
			const answer = (await response.json()) as { folder?: string; files?: unknown[]; problem?: typeof folderProblem };
			if (!response.ok) {
				folderProblem = answer.problem ?? 'failed';
				return;
			}
			folder = answer.folder ?? '';
			found = answer.folder ? (answer.files?.length ?? 0) : null;
			folderProblem = answer.problem ?? '';
		} catch {
			folderProblem = 'failed';
		} finally {
			saving = false;
		}
	}
	$effect(() => {
		if (d.look === 'pictures') void pictures();
	});
	const FOLDER_PROBLEMS = {
		missing: m.look_folder_missing,
		'not-absolute': m.look_folder_not_absolute,
		failed: m.look_folder_failed
	} as const;

	function set(display: Partial<DisplaySettings> | { reactTo: Partial<LookSettings['reactTo']> }) {
		room?.send({ type: 'display', display: display as Partial<DisplaySettings> });
	}

	const VIDEO: [VideoMode, () => string][] = [
		['full', m.look_video_full],
		['corner', m.look_video_corner],
		['skip', m.look_video_skip]
	];
	const LOOK_TILES: { id: Look | null; name: () => string; text: () => string; cost: () => string; swatch: string }[] = [
		{
			id: 'glow',
			name: m.look_glow,
			text: m.look_glow_text,
			cost: m.look_cost_light,
			swatch: 'radial-gradient(circle at 25% 30%, #ff4f9a 0%, transparent 55%), radial-gradient(circle at 75% 70%, #5b2bff 0%, transparent 60%), #0f0a1c'
		},
		{
			id: 'visualizer',
			name: m.look_visualizer,
			text: m.look_visualizer_text,
			cost: m.look_cost_medium,
			swatch: 'repeating-radial-gradient(circle at 50% 60%, rgba(255,79,154,0.7) 0 3px, transparent 3px 26px), #160c2c'
		},
		{
			id: 'shader',
			name: m.look_shader,
			text: m.look_shader_text,
			cost: m.look_cost_gpu,
			swatch: 'linear-gradient(160deg, #0b3d4f, #2b1a6b 50%, #6b1a4f)'
		},
		{ id: 'plain', name: m.look_plain, text: m.look_plain_text, cost: m.look_cost_lightest, swatch: '#0f0a1c' },
		{
			id: 'pictures',
			name: m.look_pictures,
			text: m.look_pictures_text,
			cost: m.look_cost_light,
			swatch: 'linear-gradient(135deg, #3a2a1a, #6b4a2a 40%, #1a2a3a)'
		},
		{
			id: 'photos',
			name: m.look_photos,
			text: m.look_photos_text,
			cost: m.look_cost_light,
			swatch: 'repeating-linear-gradient(90deg, #2a1b45 0 120px, #3b2a5c 120px 124px)'
		}
	];
	const VISUALIZER_NAMES: [Visualizer, () => string][] = [
		['pulse', m.look_viz_pulse],
		['bars', m.look_viz_bars],
		['ribbon', m.look_viz_ribbon],
		['starfield', m.look_viz_starfield]
	];
	const SHADER_NAMES: [Shader, () => string][] = [
		['aurora', m.look_shader_aurora],
		['nebula', m.look_shader_nebula],
		['liquid', m.look_shader_liquid]
	];
	const QUALITY_NAMES: [Quality, () => string][] = [
		['auto', m.look_quality_auto],
		['high', m.look_quality_high],
		['low', m.look_quality_low]
	];
	const STEM_NAMES = { bass: m.look_stem_bass, drums: m.look_stem_drums, vocals: m.look_stem_vocals, other: m.look_stem_other } as const;
</script>

<section class="card look" aria-labelledby="look-title">
	<h2 id="look-title"><Monitor size={22} aria-hidden="true" /> {m.look_title()}</h2>

	<label class="check"><input type="checkbox" checked={d.video} onchange={(event) => set({ video: event.currentTarget.checked })} /> {m.look_use_videos()}</label>
	{#if d.video}
		<div class="group" role="group" aria-label={m.look_video_label()}>
			{#each VIDEO as [value, label] (value)}
				<button class="btn ghost" class:selected={d.videoMode === value} aria-pressed={d.videoMode === value} onclick={() => set({ videoMode: value })}>{label()}</button>
			{/each}
		</div>
		<span class="note">{m.look_video_note()}</span>
	{/if}

	<fieldset>
		<legend>{m.look_background()}</legend>
		<div class="tiles">
			{#each LOOK_TILES as tile, index (index)}
				<label class="tile" class:on={tile.id === d.look} class:soon={!tile.id}>
					<span class="swatch" style:background={tile.swatch} aria-hidden="true"></span>
					<span class="name">
						<input type="radio" name="stage-look" checked={tile.id === d.look} disabled={!tile.id} onchange={() => tile.id && set({ look: tile.id })} />
						{tile.name()}
					</span>
					<span class="text">{tile.text()}</span>
					<span class="cost">{tile.cost()}</span>
				</label>
			{/each}
		</div>
	</fieldset>

	{#if d.look === 'pictures'}
		<fieldset>
			<legend>{m.look_folder_title()}</legend>
			<form
				class="folder"
				onsubmit={(event) => {
					event.preventDefault();
					void pictures(folder);
				}}
			>
				<label class="field grow">
					<span>{m.look_folder_field()}</span>
					<input type="text" bind:value={folder} placeholder="/home/sam/Pictures/party" autocomplete="off" spellcheck="false" />
				</label>
				<button class="btn" type="submit" disabled={saving}><FolderOpen size={18} aria-hidden="true" /> {m.look_use_folder()}</button>
			</form>
			<span class="note" role="status">
				{#if folderProblem}
					{FOLDER_PROBLEMS[folderProblem]()}
				{:else if found === null}
					{m.look_folder_hint()}
				{:else if found === 0}
					{m.look_folder_empty()}
				{:else}
					{m.look_folder_found({ count: found })}
				{/if}
			</span>
			<label class="field">
				<span>{m.look_picture_stays()}</span>
				<select value={d.pictureSeconds} onchange={(event) => set({ pictureSeconds: Number(event.currentTarget.value) as PictureSeconds })}>
					{#each PICTURE_SECONDS as seconds (seconds)}<option value={seconds}>{m.look_seconds({ count: seconds })}</option>{/each}
				</select>
			</label>
			<span class="note">{m.look_folder_private()}</span>
		</fieldset>
	{/if}

	<div class="row">
		<fieldset>
			<legend>{m.look_viz_title()}</legend>
			<label class="field">
				<span>{m.look_viz_field()}</span>
				<select value={d.visualizer} onchange={(event) => set({ visualizer: event.currentTarget.value as Visualizer })}>
					{#each VISUALIZER_NAMES as [value, label] (value)}<option {value}>{label()}</option>{/each}
				</select>
			</label>
			<label class="field">
				<span>{m.look_shader_field()}</span>
				<select value={d.shader} onchange={(event) => set({ shader: event.currentTarget.value as Shader })}>
					{#each SHADER_NAMES as [value, label] (value)}<option {value}>{label()}</option>{/each}
				</select>
			</label>
			<span class="note">{m.look_moves_with()}</span>
			<div class="group">
				{#each VISUAL_STEMS as stem (stem)}
					<label class="check"
						><input type="checkbox" checked={d.reactTo[stem]} onchange={(event) => set({ reactTo: { [stem]: event.currentTarget.checked } })} />
						{STEM_NAMES[stem]()}</label
					>
				{/each}
			</div>
		</fieldset>
		<fieldset>
			<legend>{m.look_readability()}</legend>
			<label class="field">
				<span>{m.look_dim({ percent: formatPercent(d.dim / 100) })}</span>
				<input type="range" min="0" max="100" step="5" value={d.dim} onchange={(event) => set({ dim: Number(event.currentTarget.value) })} />
			</label>
			<label class="field">
				<span>{m.look_quality()}</span>
				<select value={d.quality} onchange={(event) => set({ quality: event.currentTarget.value as Quality })}>
					{#each QUALITY_NAMES as [value, label] (value)}<option {value}>{label()}</option>{/each}
				</select>
			</label>
			<label class="check"><input type="checkbox" checked={d.cycleLooks} onchange={(event) => set({ cycleLooks: event.currentTarget.checked })} /> {m.look_cycle()}</label>
		</fieldset>
	</div>
	<span class="note">{m.look_flash_note()}</span>
</section>

<style>
	.look {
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
	fieldset {
		margin: 0;
		padding: 0.9rem;
		border: 1px solid var(--border);
		border-radius: 0.8rem;
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		min-width: 0;
	}
	legend {
		padding: 0 0.3rem;
		font-weight: 700;
	}
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
		gap: 0.7rem;
	}
	.tile {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding: 0.7rem;
		border-radius: 0.8rem;
		background: var(--surface-2);
		border: 1px solid var(--border);
		cursor: pointer;
	}
	.tile.on {
		border: 2px solid var(--accent);
	}
	.tile.soon {
		cursor: default;
		opacity: 0.7;
	}
	.swatch {
		height: 64px;
		border-radius: 0.5rem;
	}
	.name {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-weight: 700;
		min-height: var(--tap);
	}
	.name input {
		width: 1.2rem;
		height: 1.2rem;
		accent-color: var(--accent);
	}
	.text {
		color: var(--muted);
		font-size: 0.9rem;
		line-height: 1.35;
	}
	.cost {
		align-self: flex-start;
		padding: 2px 10px;
		border-radius: 999px;
		background: var(--bg);
		color: var(--gold);
		font-size: 0.8rem;
		font-weight: 700;
	}
	.row {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
		gap: 0.8rem;
	}
	.group {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.field span,
	.note {
		color: var(--muted);
		font-size: 0.9rem;
	}
	.field select,
	.field input[type='range'] {
		min-height: var(--tap);
		accent-color: var(--accent);
	}
	.folder {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.6rem;
	}
	.grow {
		flex: 1 1 260px;
	}
	.folder input {
		min-height: var(--tap);
	}
	.folder .btn {
		min-height: var(--tap);
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.check input {
		width: 1.25rem;
		height: 1.25rem;
		accent-color: var(--accent);
	}
</style>
