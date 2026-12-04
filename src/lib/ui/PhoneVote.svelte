<script lang="ts">
	// The crowd vote on a phone after someone sings (approved party modes mockup, board "Phone ·
	// Crowd vote", 2026-12-04): 1 to 5 stars or a thumbs up, one vote per phone, changeable until
	// the window closes. On a battle song with everyone singing, each singer gets their own vote.
	// The room checks every vote (src/lib/core/party/tally.ts).
	import Star from '@lucide/svelte/icons/star';
	import ThumbsUp from '@lucide/svelte/icons/thumbs-up';
	import Timer from '@lucide/svelte/icons/timer';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { myVote, votesPerSinger, type SongTally } from '#lib/core/party/tally.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, song, device, voteLive }: { room: RoomConnection; song: SongTally; device: string; voteLive: boolean } = $props();

	let now = $state(Date.now());
	$effect(() => {
		now = room.serverNow();
		const timer = setInterval(() => (now = room.serverNow()), 500);
		return () => clearInterval(timer);
	});
	const left = $derived(Math.max(0, Math.ceil((song.voteUntil - now) / 1000)));
	const singers = $derived(song.singers.map((s) => s.name).join(', '));
	/** What can be voted on: the song, or each singer of a battle song by position. */
	const targets = $derived(
		votesPerSinger(song) ? song.singers.map((s, slot) => ({ name: s.name as string | null, slot: slot as number | undefined })) : [{ name: null, slot: undefined }]
	);
	/** This phone's vote, as the room has it. */
	const mineFor = (slot: number | undefined) => (device ? (myVote(song, device, slot) ?? null) : null);

	function vote(value: number, slot: number | undefined) {
		room.send(slot === undefined ? { type: 'vote', entryId: song.entryId, value } : { type: 'vote', entryId: song.entryId, value, singer: slot });
	}
</script>

<section class="vote card" aria-labelledby="vote-title">
	<div class="top">
		<span class="eyebrow">{m.party_vote_eyebrow()}</span>
		<span class="left"><Timer size={16} aria-hidden="true" />{m.party_vote_left({ seconds: left })}</span>
	</div>
	<h2 id="vote-title" dir="auto">{m.party_vote_question({ singers })}</h2>
	<p class="note" dir="auto">{m.party_vote_song({ title: song.title })}</p>
	{#each targets as target (target.slot ?? -1)}
		{@const mine = mineFor(target.slot)}
		{#if target.name}<h3 class="who" dir="auto">{m.battle_vote_for({ name: target.name })}</h3>{/if}
		{#if song.voteStyle === 'thumbs'}
			<button class="btn big" class:selected={mine !== null} aria-pressed={mine !== null} onclick={() => vote(5, target.slot)}>
				<ThumbsUp size={28} aria-hidden="true" />{target.name ? m.battle_vote_for({ name: target.name }) : m.party_vote_thumbs()}
			</button>
			{#if mine !== null}<p class="note center">{m.party_vote_given_thumb()}</p>{/if}
		{:else}
			<div class="stars" role="group" aria-label={target.name ? m.battle_vote_for({ name: target.name }) : undefined} aria-labelledby={target.name ? undefined : 'vote-title'}>
				{#each [1, 2, 3, 4, 5] as value (value)}
					<button
						class="btn star"
						class:selected={mine === value}
						class:lit={mine !== null && value <= mine}
						aria-pressed={mine === value}
						aria-label={m.party_vote_star_label({ count: value })}
						onclick={() => vote(value, target.slot)}
					>
						<Star size={28} fill={mine !== null && value <= mine ? 'currentColor' : 'none'} aria-hidden="true" />
					</button>
				{/each}
			</div>
			{#if mine !== null}<p class="note center">{m.party_vote_given_stars({ count: mine })}</p>{/if}
		{/if}
	{/each}
	{#if !voteLive}<p class="small center">{m.party_vote_results_later()}</p>{/if}
</section>

<style>
	.vote {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		border-color: var(--accent);
	}
	.who {
		margin: 0.25rem 0 0;
		font-size: var(--text-note);
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.left {
		display: inline-flex;
		align-items: center;
		gap: 0.3rem;
		color: var(--faint);
		font-size: var(--text-small);
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.5rem;
	}
	.note,
	.small {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.small {
		color: var(--faint);
		font-size: var(--text-small);
	}
	.center {
		text-align: center;
	}
	.stars {
		display: flex;
		justify-content: space-between;
		gap: 0.4rem;
	}
	.star {
		min-width: 56px;
		min-height: 56px;
		padding: 0;
		color: var(--faint);
	}
	.star.lit {
		color: var(--gold);
	}
	.big {
		min-height: 56px;
		font-size: 1.1rem;
	}
</style>
