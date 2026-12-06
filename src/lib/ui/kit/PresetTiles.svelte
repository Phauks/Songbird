<script lang="ts">
	// A row of preset tiles that wraps, never scrolls sideways (approved mixer mockup, 2026-12-04).
	// Each tile shows small bars for the levels the preset sets, its name, and a line under it;
	// the tile that matches what is set now gets a pink edge and a tick. The last tile saves.
	// `compact` makes each tile one short row (bars, then the name, no line under it), for the
	// presets beside the faders in Mixer (Trevor, 2026-12-06: "combine presets into sliders area").
	import Check from '@lucide/svelte/icons/check';
	import Plus from '@lucide/svelte/icons/plus';

	type Tile = {
		id: string;
		name: string;
		detail: string;
		/** Levels from 0 to 100; `gap` leaves a little space before a bar to start a new group. */
		bars: { level: number; gap?: boolean }[];
		on: boolean;
	};

	let {
		label,
		tiles,
		onpick,
		saveLabel,
		onsave,
		min = '8rem',
		compact = false
	}: {
		/** Names the group for screen readers. */
		label: string;
		tiles: readonly Tile[];
		onpick: (id: string) => void;
		saveLabel: string;
		onsave: () => void;
		/** The narrowest a tile gets. */
		min?: string;
		/** One short row per tile. */
		compact?: boolean;
	} = $props();
</script>

<div class="tiles" class:compact role="group" aria-label={label} style:--min={min}>
	{#each tiles as tile (tile.id)}
		<button class="tile" class:on={tile.on} aria-pressed={tile.on} onclick={() => onpick(tile.id)}>
			<span class="bars" aria-hidden="true">
				{#each tile.bars as bar, index (index)}
					<span class="bar" class:gap={bar.gap}><span style:height="{bar.level}%"></span></span>
				{/each}
			</span>
			<span class="words">
				<span class="name" dir="auto">{tile.name}</span>
				{#if !compact}<span class="detail">{tile.detail}</span>{/if}
			</span>
			{#if tile.on}<span class="tick" aria-hidden="true"><Check size={13} strokeWidth={3} /></span>{/if}
		</button>
	{/each}
	<button class="tile save" onclick={onsave}><Plus size={22} aria-hidden="true" />{saveLabel}</button>
</div>

<style>
	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(var(--min), 1fr));
		gap: 0.6rem;
	}
	.tile {
		position: relative;
		min-width: 0;
		min-height: 5.5rem;
		box-sizing: border-box;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		border: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--text);
		font: inherit;
		text-align: start;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		gap: 0.4rem;
		cursor: pointer;
	}
	.tile.on {
		border: 2px solid var(--accent);
		background: var(--surface-3);
	}
	.bars {
		display: flex;
		align-items: flex-end;
		gap: 4px;
		height: 30px;
	}
	.bar {
		width: 9px;
		height: 100%;
		border-radius: 3px;
		background: var(--bg);
		display: flex;
		align-items: flex-end;
		overflow: hidden;
	}
	.bar.gap {
		margin-inline-start: 6px;
	}
	.bar span {
		width: 100%;
		border-radius: 3px;
		background: var(--faint);
	}
	.tile.on .bar span {
		background: var(--pink);
	}
	.words {
		display: flex;
		flex-direction: column;
		line-height: 1.2;
		min-width: 0;
	}
	.name {
		font-weight: 700;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.detail {
		font-size: var(--text-small);
		color: var(--muted);
	}
	.tick {
		position: absolute;
		top: 0.45rem;
		inset-inline-end: 0.45rem;
		width: 20px;
		height: 20px;
		border-radius: var(--radius-pill);
		background: var(--accent);
		color: var(--accent-ink);
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.save {
		border-style: dashed;
		border-color: var(--border-strong);
		background: transparent;
		color: var(--pink);
		font-weight: 700;
		align-items: center;
		justify-content: center;
		text-align: center;
	}
	.compact {
		gap: 0.4rem;
	}
	.compact .tile {
		min-height: var(--tap);
		padding: 0.35rem 0.6rem;
		flex-direction: row;
		align-items: center;
		justify-content: flex-start;
		gap: 0.5rem;
	}
	.compact .bars {
		flex: none;
		gap: 2px;
		height: 20px;
	}
	.compact .bar {
		width: 4px;
		border-radius: 2px;
	}
	.compact .bar.gap {
		margin-inline-start: 3px;
	}
	/* In a row the pink edge marks the pick, so the name keeps the tick's room. */
	.compact .tick {
		display: none;
	}
	.compact .save {
		flex-direction: row;
		gap: 0.35rem;
		font-size: var(--text-note);
	}
	.tile:focus-visible {
		outline: 3px solid var(--pink);
		outline-offset: 2px;
	}
</style>
