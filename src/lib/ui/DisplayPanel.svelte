<script lang="ts">
	// Admin's "TV display" card (approved Admin mockup, 2026-12-03): the notes lane, its style, and
	// how duet parts show. Every lane style stays a choice (Trevor, 2026-12-03).
	import { PARTS_VIEWS, type DisplaySettings, type RoomState } from '#lib/core/room/queue.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import Field from '#lib/ui/kit/Field.svelte';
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
	<CardTitle id="display-title">{m.admin_display_title()}</CardTitle>
	{#if live}
		<Checkbox checked={live.display.notesLane} disabled={!live.scoring.tune} onchange={(checked) => setDisplay({ notesLane: checked })}>{m.admin_show_lane()}</Checkbox>
		{#if !live.scoring.tune}
			<span class="note">{m.admin_lane_needs_tune()}</span>
		{:else if live.display.notesLane}
			<Field label={m.admin_lane_style()}>
				<select value={live.display.laneStyle} onchange={(event) => setDisplay({ laneStyle: event.currentTarget.value as DisplaySettings['laneStyle'] })}>
					{#each LANE_STYLE_NAMES as [value, label] (value)}<option {value}>{label()}</option>{/each}
				</select>
			</Field>
		{/if}
		<Field label={m.parts_view_label()}>
			<select value={live.display.partsView} onchange={(event) => setDisplay({ partsView: event.currentTarget.value as DisplaySettings['partsView'] })}>
				{#each PARTS_VIEWS as value (value)}<option {value}>{PARTS_VIEW_NAMES[value]()}</option>{/each}
			</select>
		</Field>
		<span class="note">{m.admin_display_note()}</span>
	{/if}
</section>

<style>
	.display {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
