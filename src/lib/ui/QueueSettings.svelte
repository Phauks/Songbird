<script lang="ts">
	// The Queue card's "..." settings (approved "Next song and player controls" mockup, 2026-12-04,
	// https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu#page-next-song): start the next song by
	// itself, the wait before it in 5 s steps, and new singers first. Shuffle is its own button beside it (QueuePanel).
	import { AUTO_NEXT_MAX, AUTO_NEXT_STEP, type QueueSettings, type RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import Stepper from '#lib/ui/kit/Stepper.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();

	let open = $state(false);
	const settings = $derived(live.queueSettings);

	function change(next: Partial<QueueSettings>) {
		room?.send({ type: 'queueSettings', settings: next });
	}
</script>

<Menu label={m.queue_settings_label()} title={m.queue_settings_label()} kind="dialog" width="340px" bind:open>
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
</Menu>

<style>
	.settings {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 6px 8px 8px;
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
