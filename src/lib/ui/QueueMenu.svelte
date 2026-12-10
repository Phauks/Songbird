<script lang="ts">
	// A queued song's "..." menu (approved queue row mockup, Trevor 2026-12-04: "add ... menu to
	// songs in queue to delete, move to top, move to bottom, favorite, etc",
	// https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu). Below the button on wide screens, a
	// panel at the bottom of the screen on narrow ones (kit/Menu.svelte). Moves come from queue-moves.ts.
	// Since the simpler queue row (Trevor 2026-12-10, "Lets go for B";
	// https://claude.ai/artifact/4gPh5nEC6Bv8j9tkGQUrNp#artboard-Menu) the song's length, its like,
	// Battle and Team relay live here instead of in the row.
	import type { QueueEntry } from '#lib/core/room/queue.ts';
	import { queueMoves, type QueueMove } from '#lib/core/room/queue-moves.ts';
	import { prepBadge, type SongPrep } from '#lib/core/prep/prep.ts';
	import { songKey } from '#lib/core/songs/library.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import SongPageItems from '#lib/ui/SongPageItems.svelte';
	import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Check, Cpu, FileMusic, Heart, HeartOff, ListPlus, MicVocal, RotateCw, Scissors, ScrollText, Trash, UserPlus, Users } from '#lib/ui/icons.ts';
	import Swords from '@lucide/svelte/icons/swords';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import type { SongLength } from '#lib/core/playback/trim.ts';
	import { LENGTHS } from '#lib/ui/song-length.ts';
	import Menu from '#lib/ui/kit/Menu.svelte';
	import { playlistSave } from '#lib/client/playlists.svelte.ts';
	import { recordingChange } from '#lib/client/recording.svelte.ts';
	import { lyricsDetailsOpen } from '#lib/client/lyrics-details.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		room,
		entry,
		index,
		count,
		length,
		prep,
		hostKey,
		line,
		onsingers,
		onbattle,
		relay
	}: {
		room: RoomConnection | null;
		entry: QueueEntry;
		/** Its place in the queue, from 0. */
		index: number;
		/** Songs in the queue. */
		count: number;
		/** The length this song plays at: its own, or the room's. */
		length: SongLength;
		prep: SongPrep | undefined;
		hostKey: string;
		/** The row's second line (artist and singers), shown at the top of the menu. */
		line: string;
		/** Opens the row's singer picker. */
		onsingers: () => void;
		/** Opens the Battle sheet for this song; missing while battles are off. */
		onbattle?: () => void;
		/** Is this song a team relay; missing when it can't be one. */
		relay?: boolean;
	} = $props();

	const badge = $derived(prepBadge(prep));
	const moves = $derived(queueMoves(index, count));
	const key = $derived(songKey(entry.song));
	const liked = $derived(!!room?.library?.favorites.some((favorite) => songKey(favorite.song) === key));
	const lengths = LENGTHS.map(([label, value]) => ({ value, label: label() }));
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

<Menu label={m.queue_more_label({ title: entry.song.title })} width="348px">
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
		<button role="menuitem" onclick={() => pick(() => recordingChange.open(entry.song))}><FileMusic size={18} aria-hidden="true" />{m.recording_change()}</button>
		<button role="menuitem" onclick={() => pick(() => lyricsDetailsOpen.open(entry.song))}><ScrollText size={18} aria-hidden="true" />{m.lyrics_details_open()}</button>
		<!-- Songs go in right away and singers are fixed later (Trevor 2026-12-04), so both are one tap here. -->
		<button role="menuitem" onclick={() => pick(onsingers)}><MicVocal size={18} aria-hidden="true" />{entry.singer ? m.queue_change_singers() : m.queue_pick_singer()}</button>
		{#if entry.singer}
			<button role="menuitem" onclick={() => pick(onsingers)}><UserPlus size={18} aria-hidden="true" />{m.queue_add_partner()}</button>
		{/if}
		{#if onbattle}
			<button role="menuitem" onclick={() => pick(onbattle)}><Swords size={18} aria-hidden="true" />{m.battle_make()}</button>
		{/if}
		{#if relay !== undefined}
			<button role="menuitemcheckbox" aria-checked={relay} onclick={() => room?.send({ type: 'teamRelay', entryId: entry.id, on: !relay })}
				><Users size={18} aria-hidden="true" /><span class="grow">{m.teams_relay_make()}</span>{#if relay}<Check size={18} aria-hidden="true" />{/if}</button
			>
		{/if}
		<!-- A pick shows at once and the menu stays open, so the host sees it land. -->
		<div class="length">
			<span class="name"><Scissors size={18} aria-hidden="true" />{m.queue_length()}</span>
			<Choices look="chips" label={m.admin_length_of({ title: entry.song.title })} items={lengths} value={length} onpick={(value) => room?.send({ type: 'setLength', entryId: entry.id, length: value })} />
		</div>
		<button
			role="menuitemcheckbox"
			aria-checked={liked}
			onclick={() => (liked ? room?.send({ type: 'unfavorite', key }) : room?.send({ type: 'favorite', song: entry.song, on: true }))}
		>
			{#if liked}<HeartOff size={18} aria-hidden="true" />{m.queue_unlike()}{:else}<Heart size={18} aria-hidden="true" />{m.queue_like()}{/if}
		</button>
		{#if moves.length}
			<hr />
			{#each moves as { move, toIndex } (move)}
				{@const Icon = MOVE_ICONS[move]}
				<button role="menuitem" onclick={() => pick(() => room?.send({ type: 'move', entryId: entry.id, toIndex }))}><Icon size={18} aria-hidden="true" />{MOVE_WORDS[move]()}</button>
			{/each}
		{/if}
		<hr />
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
	.grow {
		flex: 1;
	}
	.length {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 8px 12px 10px;
	}
	.length .name {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.length .name :global(svg) {
		flex: none;
		color: var(--pink);
	}
	/* The choices line up with the item names above and below them. */
	.length :global(.group) {
		justify-content: flex-start;
		padding-inline-start: 30px;
	}
</style>
