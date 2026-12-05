<script lang="ts">
	// "Suggested for the room", the top of Discover on the host screen (approved Discover mockup,
	// Trevor 2026-12-05: "discover can be where recommendations pickup";
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-discover). Everyone, or one singer at a
	// time; each row says why it is there. Six show; Show more opens the whole list on a page of its
	// own (`full`), with Back. The switches for suggestions stay in Settings (SuggestionsPanel).
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import type { SuggestedSong } from '#lib/core/suggest/rank.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import { browsing } from '#lib/client/browse.svelte.ts';
	import { suggestFor } from '#lib/client/discover.svelte.ts';
	import { roomLineOf } from '#lib/ui/suggest-format.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import SongRow from '#lib/ui/SongRow.svelte';
	import { m } from '#lib/paraglide/messages.js';
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';

	let { room, actions, full = false }: { room: RoomConnection | null; actions: SongActions; full?: boolean } = $props();

	/** Rows before Show more: two columns of three (mockup). */
	const SHOWN = 6;
	const titleId = $props.id();

	// Asks again whenever the pick changes, and when the connection comes back.
	$effect(() => {
		if (!room?.connected) return;
		const name = suggestFor.name;
		// Longer lists than a phone's, so Show more has more to show (Trevor, 2026-12-05: "it only showed 8").
		room.send(name ? { type: 'suggest', mode: 'me', singer: name, more: true } : { type: 'suggest', mode: 'room', more: true });
	});

	/** The answer for the pick on screen; an older one for someone else is not shown. */
	const view = $derived.by(() => {
		const v = room?.suggestions;
		if (!v) return null;
		const name = suggestFor.name;
		if (name ? v.mode !== 'me' || !sameSinger(v.singer, name) : v.mode !== 'room') return null;
		return v;
	});

	/** Singers to pick from: the session's singers, kept while one of them is picked. */
	let names = $state<string[]>([]);
	$effect(() => {
		const v = view;
		if (!v) return;
		const found = v.mode === 'room' ? v.partners : [v.singer, ...v.partners];
		const kept = names.filter((name) => found.some((other) => sameSinger(other, name)));
		const added = found.filter((name) => !kept.some((other) => sameSinger(other, name)));
		if (added.length || kept.length !== names.length) names = [...kept, ...added];
	});

	const off = $derived(!!view && !view.fits && !view.taste);
	const rows = $derived(view ? [...view.shelves.well, ...view.shelves.like] : []);
	const shown = $derived(full ? rows : rows.slice(0, SHOWN));

	/** + for a picked singer adds the song for them, in the key that suits them; for everyone, like search. */
	function rowActions(s: SuggestedSong): SongActions {
		const name = suggestFor.name;
		if (!name) return actions;
		return {
			...actions,
			add(song: Song) {
				const key = s.fit?.keyShift ?? 0;
				room?.send({ type: 'enqueue', song, singer: name, ...(key ? { key } : {}) });
			}
		};
	}

	function pick(name: string) {
		suggestFor.name = name;
	}
</script>

<section class="suggested" class:full aria-labelledby={titleId}>
	<div class="head">
		{#if full}<h1 id={titleId}>{m.discover_suggested_title()}</h1>{:else}<CardTitle id={titleId}>{m.discover_suggested_title()}</CardTitle>{/if}
		{#if names.length}
			<div class="who" role="group" aria-label={m.discover_suggested_for()}>
				<button class="chip" class:selected={!suggestFor.name} aria-pressed={!suggestFor.name} onclick={() => pick('')}>{m.discover_everyone()}</button>
				{#each names as name (name)}
					{@const on = !!suggestFor.name && sameSinger(suggestFor.name, name)}
					<button class="chip" class:selected={on} aria-pressed={on} onclick={() => pick(name)} dir="auto">{name}</button>
				{/each}
			</div>
		{/if}
		{#if !full && rows.length > SHOWN}
			<button class="btn more" onclick={() => browsing.open({ kind: 'suggested', id: '' })}>{m.discover_show_more()}</button>
		{/if}
	</div>

	{#if !view}
		<ul class="rows" aria-hidden="true">
			{#each { length: SHOWN } as _, index (index)}<li><SongRow /></li>{/each}
		</ul>
	{:else if off}
		<p class="note">{m.discover_suggested_off()}</p>
	{:else if !rows.length}
		<p class="note">{suggestFor.name ? m.suggest_well_empty() : m.suggest_room_empty()}</p>
	{:else}
		<ul class="rows">
			{#each shown as s (s.key)}
				<li><SongRow song={s.song} actions={rowActions(s)} line={roomLineOf(s, suggestFor.name)} /></li>
			{/each}
		</ul>
	{/if}
	<span class="note"
		><ParaglideMessage message={m.discover_suggested_note} inputs={{}}
			>{#snippet link({ children })}<a href="https://listenbrainz.org/" target="_blank" rel="noopener noreferrer">{@render children?.()}</a>{/snippet}</ParaglideMessage
		></span
	>
</section>

<style>
	.suggested {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
		container-type: inline-size;
	}
	.head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	h1 {
		margin: 0;
		font-family: var(--font-display);
		font-size: clamp(1.5rem, 3vw, 2rem);
	}
	.who {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem;
	}
	/* The kit's chip, at the tap size. */
	.chip {
		min-height: var(--tap);
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.more {
		margin-inline-start: auto;
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.4rem;
	}
	/* Two songs side by side when there is room (mockup), as in Charts. */
	@container (min-width: 52rem) {
		.rows {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			column-gap: 0.9rem;
		}
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.note a {
		color: var(--pink);
	}
</style>
