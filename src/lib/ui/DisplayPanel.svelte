<script lang="ts">
	// Admin's "TV display" card (approved Admin mockup, 2026-12-03): the notes lane, its style, and
	// how duet parts show. Every lane style stays a choice (Trevor, 2026-12-03).
	import { PARTS_VIEWS, type DisplaySettings, type RoomState } from '#lib/core/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const LANE_STYLE_NAMES: [DisplaySettings['laneStyle'], () => string][] = [
		['bars', m.admin_lane_bars],
		['phrase', m.admin_lane_phrase],
		['words', m.admin_lane_words],
		['ribbon', m.admin_lane_ribbon],
		['meter', m.admin_lane_meter]
	];
	const PARTS_VIEW_NAMES: Record<DisplaySettings['partsView'], () => string> = { tags: m.parts_view_tags, sides: m.parts_view_sides };

	function setDisplay(display: Partial<DisplaySettings>) {
		room?.send({ type: 'display', display });
	}
</script>

<section class="card display" aria-labelledby="display-title">
	<h2 id="display-title">{m.admin_display_title()}</h2>
	{#if live}
		<label class="check"><input type="checkbox" checked={live.display.notesLane} disabled={!live.scoring.tune} onchange={(event) => setDisplay({ notesLane: event.currentTarget.checked })} /> {m.admin_show_lane()}</label>
		{#if !live.scoring.tune}
			<span class="note">{m.admin_lane_needs_tune()}</span>
		{:else if live.display.notesLane}
			<label class="field">
				<span>{m.admin_lane_style()}</span>
				<select value={live.display.laneStyle} onchange={(event) => setDisplay({ laneStyle: event.currentTarget.value as DisplaySettings['laneStyle'] })}>
					{#each LANE_STYLE_NAMES as [value, label] (value)}<option {value}>{label()}</option>{/each}
				</select>
			</label>
		{/if}
		<label class="field">
			<span>{m.parts_view_label()}</span>
			<select value={live.display.partsView} onchange={(event) => setDisplay({ partsView: event.currentTarget.value as DisplaySettings['partsView'] })}>
				{#each PARTS_VIEWS as value (value)}<option {value}>{PARTS_VIEW_NAMES[value]()}</option>{/each}
			</select>
		</label>
		<span class="note">{m.admin_display_note()}</span>
	{/if}
</section>

<style>
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	.display {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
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
		flex: none;
		accent-color: var(--accent);
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.field span {
		color: var(--muted);
		font-size: 0.9rem;
	}
	select {
		min-height: var(--tap);
		border-radius: var(--radius);
		background: var(--surface-2);
		border: 1px solid var(--border);
		padding: 0 0.75rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 0.9rem;
	}
</style>
