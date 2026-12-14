<script lang="ts">
	// For you at the top of Discover on a guest's device (approved Discover mockup, Trevor
	// 2026-12-05: "discover can be where recommendations pickup";
	// https://claude.ai/artifact/GkSrLLAhuxa8JzYsJ4Bbfy#page-discover). The first few songs picked
	// for this person, each with why; Show more opens the whole For you (PhoneForYou) with Back.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import type { SuggestedSong } from '#lib/core/suggest/rank.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { browsing } from '#lib/client/browse.svelte.ts';
	import { preview } from '#lib/client/preview.svelte.ts';
	import { roomLineOf, YOU } from '#lib/ui/suggest-format.ts';
	import SongRow from '#lib/ui/SongRow.svelte';
	import { m } from '#lib/paraglide/messages.js';

	let { room, name, actions }: { room: RoomConnection; name: string; actions: SongActions } = $props();

	const SHOWN = 3;
	const titleId = $props.id();

	$effect(() => {
		if (room.connected) room.send({ type: 'suggest', mode: 'me' });
	});

	const view = $derived(room.suggestions?.mode === 'me' ? room.suggestions : null);
	const rows = $derived(view ? [...view.shelves.well, ...view.shelves.like] : []);

	/** + adds the song for this person, in the key that suits them (as in For you). */
	function rowActions(s: SuggestedSong): SongActions {
		return {
			...actions,
			add(song: Song) {
				const key = s.fit?.keyShift ?? 0;
				preview.added(song.id);
				room.send({ type: 'enqueue', song, singer: name, ...(key ? { key } : {}) });
			}
		};
	}
</script>

<section class="foryou" aria-labelledby={titleId}>
	<div class="head">
		<h2 id={titleId}>{m.discover_for_you_title()}</h2>
		{#if view}<button class="btn" onclick={() => browsing.open({ kind: 'suggested', id: '' })}>{m.discover_show_more()}</button>{/if}
	</div>
	{#if view && !rows.length}
		<!-- Nothing yet: Show more still opens For you, with the range check. -->
		<p class="note">{m.suggest_like_empty()}</p>
	{:else}
		<ul class="rows" aria-hidden={!view}>
			{#if !view}
				{#each { length: SHOWN } as _, index (index)}<li><SongRow /></li>{/each}
			{:else}
				{#each rows.slice(0, SHOWN) as s (s.key)}
					<li><SongRow song={s.song} actions={rowActions(s)} line={roomLineOf(s, YOU)} /></li>
				{/each}
			{/if}
		</ul>
	{/if}
</section>

<style>
	.foryou {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		/* Show more's height before the list comes, so the title does not move down when it does. */
		min-height: var(--tap);
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--text-title);
	}
	.note {
		margin: 0;
		color: var(--muted);
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
</style>
