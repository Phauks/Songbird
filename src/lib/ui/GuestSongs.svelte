<script lang="ts">
	// "Your songs" on guest devices: this device's songs in the queue, each with its place in line and
	// about how long until it, and X to take it back out (approved Phone mockup, 2026-12-03).
	import { secondsUntil, type QueueEntry, type RoomState } from '#lib/core/room/queue.ts';
	import { formatWait, type RoomConnection } from '#lib/client/room.svelte.ts';
	import { hiddenTitle } from '#lib/core/party/roulette.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { X } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		live,
		mine,
		id
	}: {
		room: RoomConnection;
		live: RoomState;
		/** This device's songs, with their place in the whole queue. */
		mine: { entry: QueueEntry; index: number }[];
		/** The title's id, so two copies on one page (narrow and wide) stay apart. */
		id: string;
	} = $props();

	function waitText(index: number, entryId: string): string {
		const seconds = secondsUntil(live, entryId, room.now) ?? 0;
		const place = index === 0 ? m.phone_you_are_next() : m.phone_place_in_line({ place: index + 1 });
		return m.phone_wait_line({ place, wait: formatWait(seconds) });
	}
</script>

<section class="mine" aria-labelledby={id}>
	<span {id} class="eyebrow">{m.phone_your_songs()}</span>
	{#each mine as { entry, index } (entry.id)}
		<div class="row">
			<SongArt song={entry.song} />
			<div class="text">
				<strong dir="auto">{hiddenTitle(entry, false) ? m.roulette_mystery_song() : entry.song.title}</strong>
				<span class:next={index === 0}>{waitText(index, entry.id)}</span>
			</div>
			<button
				class="btn ghost icon"
				aria-label={m.phone_remove_song({ title: entry.song.title })}
				onclick={() => room.send({ type: 'remove', entryId: entry.id })}
			>
				<X size={18} aria-hidden="true" />
			</button>
		</div>
	{/each}
</section>

<style>
	.mine {
		padding: 14px;
		border-radius: 16px;
		background: var(--hero);
		border: 1px solid var(--border-strong);
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.text strong {
		font-size: 16px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.text span {
		font-size: 14px;
		color: var(--muted);
	}
	.text span.next {
		color: var(--gold);
	}
</style>
