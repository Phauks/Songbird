<script lang="ts">
	// The queue's settings (approved "Next song and player controls" mockup, 2026-12-04,
	// https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu#page-next-song): start the next song by
	// itself, the wait before it in 5 s steps, and new singers first. A section of Settings (approved
	// "One place for settings" mockup, 2026-12-05); Shuffle stays on the queue, since it is an action.
	import { AUTO_NEXT_MAX, AUTO_NEXT_STEP, type QueueSettings, type RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import Stepper from '#lib/ui/kit/Stepper.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	const settings = $derived(live.queueSettings);

	function change(next: Partial<QueueSettings>) {
		room?.send({ type: 'queueSettings', settings: next });
	}
</script>

<section class="card queue-settings" aria-labelledby="queue-settings-title">
	<CardTitle id="queue-settings-title">{m.admin_queue_title()}</CardTitle>
	<div class="settings">
		<SwitchRow title={m.queue_auto_next()} note={m.queue_auto_next_note()} checked={settings.autoNext} onclick={() => change({ autoNext: !settings.autoNext })} />
		<div class="wait">
			<span>{m.queue_wait()}</span>
			<Stepper
				label={m.queue_wait()}
				value={m.queue_wait_value({ seconds: settings.wait })}
				downLabel={m.queue_wait_less()}
				upLabel={m.queue_wait_more()}
				canDown={settings.wait > 0}
				canUp={settings.wait < AUTO_NEXT_MAX}
				ondown={() => change({ wait: Math.max(0, settings.wait - AUTO_NEXT_STEP) })}
				onup={() => change({ wait: Math.min(AUTO_NEXT_MAX, settings.wait + AUTO_NEXT_STEP) })}
			/>
		</div>
		<SwitchRow divided title={m.queue_new_first()} note={m.queue_new_first_note()} checked={settings.newSingersFirst} onclick={() => change({ newSingersFirst: !settings.newSingersFirst })} />
	</div>
</section>

<style>
	.settings {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.wait {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.wait > span {
		color: var(--muted);
		font-size: var(--text-small);
	}
</style>
