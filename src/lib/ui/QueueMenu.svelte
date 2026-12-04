<script lang="ts">
	// A queued song's "..." menu (approved queue row mockup, Trevor 2026-12-04: "add ... menu to
	// songs in queue to delete, move to top, move to bottom, favorite, etc",
	// https://claude.ai/artifact/8pHeVja4TPW6MakAHzjKMu). Below the button on wide screens, a
	// panel at the bottom of the screen on narrow ones. Moves come from queue-moves.ts.
	import type { QueueEntry } from '#lib/core/room/queue.ts';
	import { queueMoves, type QueueMove } from '#lib/core/room/queue-moves.ts';
	import { prepBadge, type SongPrep } from '#lib/core/prep/prep.ts';
	import { songKey } from '#lib/core/songs/library.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { ArrowDown, ArrowDownToLine, ArrowUp, ArrowUpToLine, Cpu, Ellipsis, Heart, HeartOff, MicVocal, RotateCw, Trash, UserPlus, X } from '#lib/ui/icons.ts';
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

	let root = $state<HTMLElement | null>(null);
	let open = $state(false);
	const menuId = $props.id();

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

	/** Runs a menu choice, then closes the menu. */
	function pick(run: () => void) {
		run();
		open = false;
	}
</script>

<svelte:window
	onpointerdown={(event) => {
		if (open && root && !root.contains(event.target as Node)) open = false;
	}}
	onkeydown={(event) => {
		if (event.key === 'Escape' && open) open = false;
	}}
/>

<div class="queuemenu" bind:this={root}>
	<button
		class="btn ghost icon more"
		class:on={open}
		aria-label={m.queue_more_label({ title: entry.song.title })}
		aria-haspopup="menu"
		aria-expanded={open}
		aria-controls={menuId}
		onclick={() => (open = !open)}
	>
		<Ellipsis size={20} aria-hidden="true" />
	</button>

	{#if open}
		<div class="scrim" aria-hidden="true"></div>
		<div class="menu" id={menuId} role="menu" aria-label={m.queue_more_label({ title: entry.song.title })}>
			<div class="song">
				<SongArt song={entry.song} size={44} radius={10} />
				<span class="text">
					<strong dir="auto">{entry.song.title}</strong>
					<span dir="auto">{line}</span>
				</span>
				<button class="btn ghost icon" aria-label={m.common_close()} onclick={() => (open = false)}><X size={18} aria-hidden="true" /></button>
			</div>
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
			<hr />
			<button role="menuitem" class="remove" onclick={() => pick(() => room?.send({ type: 'remove', entryId: entry.id }))}><Trash size={18} aria-hidden="true" />{m.queue_remove()}</button>
		</div>
	{/if}
</div>

<style>
	.queuemenu {
		position: relative;
		display: flex;
	}
	.more.on {
		border-color: var(--pink);
		background: var(--accent-soft);
	}
	.scrim {
		display: none;
	}
	.menu {
		position: absolute;
		top: calc(100% + 6px);
		inset-inline-end: 0;
		z-index: 25;
		width: 280px;
		box-sizing: border-box;
		display: flex;
		flex-direction: column;
		padding: 6px;
		border-radius: var(--radius-card);
		border: 1px solid var(--border-strong);
		background: var(--surface-3);
		box-shadow: 0 18px 40px var(--scrim);
	}
	.song {
		display: none;
	}
	[role='menuitem'] {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: var(--tap);
		padding: 0 12px;
		border: 0;
		border-radius: var(--radius);
		background: transparent;
		color: var(--text);
		font: inherit;
		text-align: start;
		cursor: pointer;
	}
	[role='menuitem'] :global(svg) {
		flex: none;
		color: var(--pink);
	}
	[role='menuitem']:hover,
	[role='menuitem']:focus-visible {
		background: var(--accent-soft);
	}
	.remove,
	.remove :global(svg) {
		color: var(--danger);
	}
	hr {
		width: calc(100% - 16px);
		margin: 4px 8px;
		border: 0;
		border-top: 1px solid var(--border);
	}
	@media (max-width: 640px) {
		.scrim {
			display: block;
			position: fixed;
			inset: 0;
			z-index: 24;
			background: var(--scrim);
		}
		.menu {
			position: fixed;
			top: auto;
			bottom: 0;
			inset-inline: 0;
			width: auto;
			max-height: 85dvh;
			overflow-y: auto;
			padding: 10px 12px 16px;
			border-radius: var(--radius-card) var(--radius-card) 0 0;
			background: var(--surface);
		}
		.song {
			display: flex;
			align-items: center;
			gap: 10px;
			padding: 0 6px 10px;
			margin-bottom: 4px;
			border-bottom: 1px solid var(--border);
		}
		.song .text {
			flex: 1;
			min-width: 0;
			display: flex;
			flex-direction: column;
		}
		.song .text span {
			color: var(--muted);
			font-size: var(--text-small);
		}
		[role='menuitem'] {
			min-height: 48px;
		}
	}
</style>
