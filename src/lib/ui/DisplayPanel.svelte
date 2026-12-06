<script lang="ts">
	// Admin's "TV display" card (approved Admin mockup, 2026-12-03): the parts of the TV the host
	// shows or hides and the scan code choice (mockup approved 2026-12-04), the notes lane, its style,
	// and how duet parts show. Every lane style stays a choice (Trevor, 2026-12-03).
	import { PARTS_VIEWS, TOGETHER_LANES, type DisplaySettings, type JoinCodeShow, type RoomState } from '#lib/core/room/queue.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import Field from '#lib/ui/kit/Field.svelte';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState | null } = $props();

	const LANE_STYLE_NAMES: [DisplaySettings['laneStyle'], () => string][] = [
		['staff', m.admin_lane_staff],
		['bars', m.admin_lane_bars],
		['phrase', m.admin_lane_phrase],
		['words', m.admin_lane_words],
		['ribbon', m.admin_lane_ribbon],
		['meter', m.admin_lane_meter]
	];
	type Part = 'upNext' | 'roomCode' | 'phones' | 'facts';
	const PARTS: [Part, () => string][] = [
		['upNext', m.admin_tv_up_next],
		['roomCode', m.admin_tv_room_code],
		['phones', m.admin_tv_phones],
		['facts', m.admin_tv_facts]
	];
	const JOIN_CODE_NAMES: [JoinCodeShow, () => string][] = [
		['always', m.admin_tv_join_always],
		['between', m.admin_tv_join_between],
		['hidden', m.admin_tv_join_hidden]
	];
	const PARTS_VIEW_NAMES: Record<DisplaySettings['partsView'], () => string> = { tags: m.parts_view_tags, sides: m.parts_view_sides };
	const TOGETHER_LANE_NAMES: Record<DisplaySettings['togetherLane'], () => string> = { one: m.together_lane_one, each: m.together_lane_each };

	function setDisplay(display: Partial<DisplaySettings>) {
		room?.send({ type: 'display', display });
	}
</script>

<section class="card display" aria-labelledby="display-title">
	<CardTitle id="display-title">{m.admin_display_title()}</CardTitle>
	{#if live}
		<div class="group" role="group" aria-labelledby="display-show">
			<span class="title" id="display-show">{m.admin_tv_show_title()}</span>
			{#each PARTS as [part, label] (part)}
				<SwitchRow title={label()} checked={live.display[part]} onclick={() => setDisplay({ [part]: !live.display[part] })} />
			{/each}
		</div>
		<div class="group divided">
			<Choices
				title={m.admin_tv_join_code()}
				look="chips"
				value={live.display.joinCode}
				items={JOIN_CODE_NAMES.map(([value, label]) => ({ value, label: label() }))}
				onpick={(joinCode) => setDisplay({ joinCode })}
			/>
			<span class="note">{m.admin_tv_join_note()}</span>
		</div>
		<div class="group divided">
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
			{#if live.display.notesLane}
				<Field label={m.together_lane_label()}>
					<select value={live.display.togetherLane} onchange={(event) => setDisplay({ togetherLane: event.currentTarget.value as DisplaySettings['togetherLane'] })}>
						{#each TOGETHER_LANES as value (value)}<option {value}>{TOGETHER_LANE_NAMES[value]()}</option>{/each}
					</select>
				</Field>
			{/if}
		</div>
		<span class="note">{m.admin_display_note()}</span>
	{/if}
</section>

<style>
	.display {
		display: flex;
		flex-direction: column;
		gap: 0.8rem;
	}
	.group {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.title {
		font-weight: 700;
		color: var(--text-soft);
		font-size: var(--text-note);
	}
	.divided {
		padding-top: 0.8rem;
		border-top: 1px solid var(--border);
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
</style>
