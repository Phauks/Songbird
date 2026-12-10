<script lang="ts">
	// What the Soundstage shows while the room is out of reach (approved mockup, 2026-12-03). No
	// error words on the Soundstage: "Back in a moment" until it reconnects, and a song paused at
	// its start waits until the host presses play.
	import { m } from '#lib/paraglide/messages.js';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { singerNames } from '#lib/client/words.ts';
	import { RotateCw } from '#lib/ui/icons.ts';

	let { connected, everConnected, live }: { connected: boolean; everConnected: boolean; live: RoomState | null } = $props();

	// A song held by song prep (playback.held) has its own "Getting this song ready" screen.
	const waitingAtStart = $derived(
		!!live?.nowPlaying &&
			!!live.playback &&
			!live.playback.held &&
			live.playback.pausedAt !== null &&
			live.playback.pausedAt - live.playback.startedAt < 500
	);
</script>

{#if everConnected && !connected}
	<div class="notice" role="status">
		<RotateCw size={56} color="#ff7ab3" aria-hidden="true" />
		<strong>{m.notice_back_soon()}</strong>
		<span>{m.notice_queue_safe()}</span>
	</div>
{:else if waitingAtStart && live?.nowPlaying}
	<div class="notice next" role="status">
		<span class="eyebrow">{m.notice_next_up()}</span>
		<strong dir="auto">{live.nowPlaying.song.title}</strong>
		<span dir="auto">{singerNames(live.nowPlaying)}</span>
		<span class="pill">{m.notice_starts_on_play()}</span>
	</div>
{/if}

<style>
	.notice {
		position: absolute;
		inset: 0;
		z-index: 20;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 18px;
		background: radial-gradient(circle at 30% 20%, var(--stage-notice-glow), var(--stage-notice-deep) 70%);
		font-family: var(--font-display);
		text-align: center;
	}
	.notice.next {
		background: linear-gradient(135deg, var(--stage-notice-next), var(--stage-notice-next-mid) 60%, var(--stage-notice-deep));
		gap: 14px;
	}
	strong {
		font-size: 56px;
	}
	span {
		font-size: 30px;
		color: var(--text-soft);
	}
	.eyebrow {
		font-size: 22px;
		font-weight: 700;
		letter-spacing: 4px;
		color: var(--stage-notice-eyebrow);
	}
	.pill {
		margin-top: 16px;
		font-size: 26px;
		border: 1px solid var(--stage-notice-pill);
		border-radius: var(--radius-pill);
		padding: 10px 26px;
	}
</style>
