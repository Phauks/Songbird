<script lang="ts">
	// A queued song's "..." menu (approved queue row mockup, Trevor 2026-12-04: "add ... menu to
	// songs in queue to delete, move to top, move to bottom, favorite, etc",
	// https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu). Below the button on wide screens, a
	// panel at the bottom of the screen on narrow ones (kit/Menu.svelte). Moves come from queue-moves.ts.
	import type { QueueEntry } from '#lib/core/room/queue.ts';
	import { queueMoves, type QueueMove } from '#lib/core/room/queue-moves.ts';
	import { prepBadge, type SongPrep } from '#lib/core/prep/prep.ts';
	import { songKey } from '#lib/core/songs/library.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import SongPageItems from '#lib/ui/SongPageItems.svelte';
	import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Cpu, Heart, HeartOff, ListPlus, MicVocal, RotateCw, Trash, UserPlus } from '#lib/ui/icons.ts';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import { playlistSave } from '#lib/client/playlists.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		entry,
		index,
		length,
		prep,
		hostKey,
		line,
		onsingers
	}: {
		room: RoomConnection | null;
		entry: QueueEntry;
		/** Its place in the queue, from 0. */
		index: number;
		length: number;
		prep: SongPrep | undefined;
		hostKey: string;
		/** The row's second line (artist and singers), shown at the top of the menu. */
		line: string;
		/** Opens the row's singer picker. */
		onsingers: () => void;
	} = $props();

	const badge = $derived(prepBadge(prep));
	const moves = $derived(queueMoves(index, length));
	const key = $derived(songKey(entry.song));
	const liked = $derived(!!room?.library?.favorites.some((favorite) => songKey(favorite.song) === key));
	const MOVE_WORDS: Record<QueueMove, () => string> = {
		top: m.queue_move_top,
		up: m.queue_move_up,
		down: m.queue_move_down,
		bottom: m.queue_move_bottom
	};
	const MOVE_ICONS = { top: ArrowUpToLine, up: ArrowUp, down: ArrowDown, bottom: ArrowDownToLine };

	function post(path: string, body?: unknown) {
		void fetch(path, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-songbird-key': hostKey },
			body: JSON.stringify(body ?? {})
		}).catch(() => undefined);
	}
</script>

<Menu label={m.queue_more_label({ title: entry.song.title })}>
	{#snippet head()}
		<SongArt song={entry.song} size={44} radius={10} />
		<span class="text">
			<strong dir="auto">{entry.song.title}</strong>
			<span dir="auto">{line}</span>
		</span>
	{/snippet}
	{#snippet children(pick)}
		{#if badge === 'failed'}
			<button role="menuitem" onclick={() => pick(() => post('/api/prep/retry', { songId: entry.song.id }))}><RotateCw size={18} aria-hidden="true" />{m.common_try_again()}</button>
		{/if}
		{#if badge === 'working'}
			<button role="menuitem" onclick={() => pick(() => post('/api/prep/swap'))}><Cpu size={18} aria-hidden="true" />{m.queue_swap()}</button>
		{/if}
		<!-- Songs go in right away and singers are fixed later (Trevor 2026-12-04), so both are one tap here. -->
		<button role="menuitem" onclick={() => pick(onsingers)}><MicVocal size={18} aria-hidden="true" />{entry.singer ? m.queue_change_singers() : m.queue_pick_singer()}</button>
		{#if entry.singer}
			<button role="menuitem" onclick={() => pick(onsingers)}><UserPlus size={18} aria-hidden="true" />{m.queue_add_partner()}</button>
		{/if}
		{#if moves.length}
			<hr />
			{#each moves as { move, toIndex } (move)}
				{@const Icon = MOVE_ICONS[move]}
				<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'move', entryId: entry.id, toIndex }))}><Icon size={18} aria-hidden="true" />{MOVE_WORDS[move]()}</button>
			{/each}
		{/if}
		<hr />
		{#if liked}
			<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'unfavorite', key }))}><HeartOff size={18} aria-hidden="true" />{m.queue_unlike()}</button>
		{:else}
			<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'favorite', song: entry.song, on: true }))}><Heart size={18} aria-hidden="true" />{m.queue_like()}</button>
		{/if}
		<button role="menuitem" onclick={() => pick(() => playlistSave.open(entry.song))}><ListPlus size={18} aria-hidden="true" />{m.song_save_playlist()}</button>
		<SongPageItems song={entry.song} {pick} />
		<hr />
		<button role="menuitem" class="danger" onclick={() => pick(() => room?.send({ type: 'remove', entryId: entry.id }))}><Trash size={18} aria-hidden="true" />{m.queue_remove()}</button>
	{/snippet}
</Menu>

<style>
	.text {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.text span {
		color: var(--muted);
		font-size: var(--text-small);
	}
</style>
