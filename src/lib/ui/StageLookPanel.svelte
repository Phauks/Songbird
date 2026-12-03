<script lang="ts">
	// Admin's "Stage look" card, from the approved mockup (2026-12-03): what the music video does,
	// the background look, the visualizer and its stems, dimming and quality, and the folder for
	// the pictures look.
	import Monitor from '@lucide/svelte/icons/monitor';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { PICTURE_SECONDS, VISUAL_STEMS, type PictureSeconds, type LookSettings, type Shader, type Visualizer, type VideoMode, type Look, type Quality } from '#lib/core/look.ts';
	import type { DisplaySettings, RoomState } from '#lib/core/queue.ts';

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
		missing: 'Can’t find that folder on this laptop. Check the path and try again.',
		'not-absolute': 'Use the folder’s full path, for example /home/sam/Pictures/party or C:\\Users\\Sam\\Pictures.',
		failed: 'Couldn’t reach Songbird on this laptop. Try again in a moment.'
	} as const;

	function set(display: Partial<DisplaySettings> | { reactTo: Partial<LookSettings['reactTo']> }) {
		room?.send({ type: 'display', display: display as Partial<DisplaySettings> });
	}

	const VIDEO: [VideoMode, string][] = [
		['full', 'Video full screen'],
		['corner', 'Video in a corner, look behind'],
		['skip', 'Skip the video, use the look']
	];
	const LOOK_TILES: { id: Look | null; name: string; text: string; cost: string; swatch: string }[] = [
		{
			id: 'glow',
			name: 'Album glow',
			text: 'Soft moving light in the colours of the song’s cover art. The default.',
			cost: 'Light on the laptop',
			swatch: 'radial-gradient(circle at 25% 30%, #ff4f9a 0%, transparent 55%), radial-gradient(circle at 75% 70%, #5b2bff 0%, transparent 60%), #0f0a1c'
		},
		{
			id: 'visualizer',
			name: 'Stem visualizer',
			text: 'Rings, bars, a ribbon or stars that move with the bass, drums and voice of this song.',
			cost: 'Medium',
			swatch: 'repeating-radial-gradient(circle at 50% 60%, rgba(255,79,154,0.7) 0 3px, transparent 3px 26px), #160c2c'
		},
		{
			id: 'shader',
			name: 'Shader scenes',
			text: 'Slow flowing scenes: aurora, nebula, liquid light. Tinted by the cover art.',
			cost: 'Needs a graphics chip',
			swatch: 'linear-gradient(160deg, #0b3d4f, #2b1a6b 50%, #6b1a4f)'
		},
		{ id: 'plain', name: 'Plain dark', text: 'No movement at all. Best for reading and for older laptops.', cost: 'Lightest', swatch: '#0f0a1c' },
		{
			id: 'pictures',
			name: 'My pictures and loops',
			text: 'Pictures and short video loops from a folder on this laptop, one after another.',
			cost: 'Light on the laptop',
			swatch: 'linear-gradient(135deg, #3a2a1a, #6b4a2a 40%, #1a2a3a)'
		},
		{
			id: 'photos',
			name: 'Guest photos',
			text: 'Photos guests send from their phones, once you choose to show them. See Guest photos below.',
			cost: 'Light on the laptop',
			swatch: 'repeating-linear-gradient(90deg, #2a1b45 0 120px, #3b2a5c 120px 124px)'
		}
	];
	const VISUALIZER_NAMES: [Visualizer, string][] = [
		['pulse', 'Pulse rings'],
		['bars', 'Spectrum bars'],
		['ribbon', 'Voice ribbon'],
		['starfield', 'Starfield']
	];
	const SHADER_NAMES: [Shader, string][] = [
		['aurora', 'Aurora'],
		['nebula', 'Nebula'],
		['liquid', 'Liquid light']
	];
	const QUALITY_NAMES: [Quality, string][] = [
		['auto', 'Auto (steps down if the laptop struggles)'],
		['high', 'High'],
		['low', 'Low power']
	];
	const STEM_NAMES = { bass: 'Bass', drums: 'Drums', vocals: 'Vocals', other: 'Other' } as const;
</script>

<section class="card look" aria-labelledby="look-title">
	<h2 id="look-title"><Monitor size={22} aria-hidden="true" /> Stage look</h2>

	<label class="check"><input type="checkbox" checked={d.video} onchange={(event) => set({ video: event.currentTarget.checked })} /> Use music videos when a song has one</label>
	{#if d.video}
		<div class="group" role="group" aria-label="When a song has a music video">
			{#each VIDEO as [value, label] (value)}
				<button class="btn ghost" class:selected={d.videoMode === value} aria-pressed={d.videoMode === value} onclick={() => set({ videoMode: value })}>{label}</button>
			{/each}
		</div>
		<span class="note">Songs without a video always use the look below.</span>
	{/if}

	<fieldset>
		<legend>Background look</legend>
		<div class="tiles">
			{#each LOOK_TILES as tile (tile.name)}
				<label class="tile" class:on={tile.id === d.look} class:soon={!tile.id}>
					<span class="swatch" style:background={tile.swatch} aria-hidden="true"></span>
					<span class="name">
						<input type="radio" name="stage-look" checked={tile.id === d.look} disabled={!tile.id} onchange={() => tile.id && set({ look: tile.id })} />
						{tile.name}
					</span>
					<span class="text">{tile.text}</span>
					<span class="cost">{tile.cost}</span>
				</label>
			{/each}
		</div>
	</fieldset>

	{#if d.look === 'pictures'}
		<fieldset>
			<legend>Pictures folder</legend>
			<form
				class="folder"
				onsubmit={(event) => {
					event.preventDefault();
					void pictures(folder);
				}}
			>
				<label class="field grow">
					<span>Folder on this laptop</span>
					<input type="text" bind:value={folder} placeholder="/home/sam/Pictures/party" autocomplete="off" spellcheck="false" />
				</label>
				<button class="btn" type="submit" disabled={saving}><FolderOpen size={18} aria-hidden="true" /> Use this folder</button>
			</form>
			<span class="note" role="status">
				{#if folderProblem}
					{FOLDER_PROBLEMS[folderProblem]}
				{:else if found === null}
					Pictures (JPEG, PNG, WebP, GIF) and video loops (MP4, WebM) are shown in name order. Loops play without sound.
				{:else if found === 0}
					No pictures or loops in that folder yet. Album glow shows until there are.
				{:else}
					{found === 1 ? '1 picture or loop' : `${found} pictures and loops`} found. New ones turn up within a minute.
				{/if}
			</span>
			<label class="field">
				<span>Each picture stays</span>
				<select value={d.pictureSeconds} onchange={(event) => set({ pictureSeconds: Number(event.currentTarget.value) as PictureSeconds })}>
					{#each PICTURE_SECONDS as seconds (seconds)}<option value={seconds}>{seconds} seconds</option>{/each}
				</select>
			</label>
			<span class="note">Only the stage can open these files. Phones and the join link can’t.</span>
		</fieldset>
	{/if}

	<div class="row">
		<fieldset>
			<legend>Visualizer and stems</legend>
			<label class="field">
				<span>Visualizer</span>
				<select value={d.visualizer} onchange={(event) => set({ visualizer: event.currentTarget.value as Visualizer })}>
					{#each VISUALIZER_NAMES as [value, label] (value)}<option {value}>{label}</option>{/each}
				</select>
			</label>
			<label class="field">
				<span>Shader scene</span>
				<select value={d.shader} onchange={(event) => set({ shader: event.currentTarget.value as Shader })}>
					{#each SHADER_NAMES as [value, label] (value)}<option {value}>{label}</option>{/each}
				</select>
			</label>
			<span class="note">Moves with</span>
			<div class="group">
				{#each VISUAL_STEMS as stem (stem)}
					<label class="check"
						><input type="checkbox" checked={d.reactTo[stem]} onchange={(event) => set({ reactTo: { [stem]: event.currentTarget.checked } })} />
						{STEM_NAMES[stem]}</label
					>
				{/each}
			</div>
		</fieldset>
		<fieldset>
			<legend>Readability and speed</legend>
			<label class="field">
				<span>Dim the look behind the lyrics: {d.dim}%</span>
				<input type="range" min="0" max="100" step="5" value={d.dim} onchange={(event) => set({ dim: Number(event.currentTarget.value) })} />
			</label>
			<label class="field">
				<span>Quality</span>
				<select value={d.quality} onchange={(event) => set({ quality: event.currentTarget.value as Quality })}>
					{#each QUALITY_NAMES as [value, label] (value)}<option {value}>{label}</option>{/each}
				</select>
			</label>
			<label class="check"><input type="checkbox" checked={d.cycleLooks} onchange={(event) => set({ cycleLooks: event.currentTarget.checked })} /> Change the look every song</label>
		</fieldset>
	</div>
	<span class="note">Visuals never flash more than three times a second, and lift during long instrumental breaks.</span>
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
