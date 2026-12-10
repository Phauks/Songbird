<script lang="ts">
	// History as one long list, split by date (Trevor, 2026-12-09: History as one long playlist
	// list, split by date), with what the approved "Sung songs and History" mockup added
	// (Trevor, 2026-12-05: "History should be like a playlist, very engageable";
	// https://claude.ai/artifact/7FGzwj6FpYSkRmaGGDy1pD): Queue one at random, Recent or Most
	// sung, and chips for one singer's songs. Every sung song is a row like any other song row
	// (preview, song page, score, heart, +, "..."). Recent shows them newest first under the day
	// they were sung, and each day can be queued again in the order it was sung. Nothing is
	// folded: the list is as long as the History. The rules are in core/songs/history.ts.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import { historyByDay, historySingers, mostSung } from '#lib/core/songs/history.ts';
	import { songKey, type SungView } from '#lib/core/songs/library.ts';
	import { pickOne } from '#lib/core/songs/playlists.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SongRow from '#lib/ui/SongRow.svelte';
	import ScoreBadge from '#lib/ui/ScoreBadge.svelte';
	import { Repeat, Shuffle } from '#lib/ui/icons.ts';
	import { dayKey, dayLabel, dayRange, joinNames } from '#lib/ui/library-format.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, actions }: { room: RoomConnection | null; actions: SongActions } = $props();

	let order = $state<'recent' | 'most'>('recent');
	/** One singer's songs, or everyone's when empty. */
	let who = $state('');

	const nights = $derived(room?.library?.nights ?? []);
	const now = $derived(room?.now ?? Date.now());
	const singers = $derived(historySingers(nights));
	const name = $derived(who || null);
	const days = $derived(order === 'recent' ? historyByDay(nights, dayKey, name) : []);
	const top = $derived(mostSung(nights, name));

	// A singer who is no longer in History goes back to everyone.
	$effect(() => {
		if (who && !singers.includes(who)) who = '';
	});

	function line(entry: SungView): string {
		const names = entry.singers.filter((singer) => singer.trim());
		return names.length ? m.history_song_line({ artist: entry.song.artist, names: joinNames(names) }) : entry.song.artist;
	}

	/** One song of those shown, any as likely as another, with no singer: the host picks who sings in the queue. */
	function queueRandom() {
		const song = pickOne(top.map((item) => item.song).filter((item) => !actions.queued(item)));
		if (song) actions.add(song);
	}
</script>

{#if !top.length && !who}
	<p class="empty">{m.history_empty()}</p>
{:else}
	<div class="bar">
		<button class="btn" onclick={queueRandom}><Shuffle size={18} aria-hidden="true" />{m.library_queue_random()}</button>
		<div class="order">
			<Choices
				look="segments"
				label={m.history_order()}
				items={[
					{ value: 'recent', label: m.history_recent() },
					{ value: 'most', label: m.history_most_sung() }
				]}
				value={order}
				onpick={(next) => (order = next)}
			/>
		</div>
	</div>
	{#if singers.length > 1}
		<Choices
			look="chips"
			align="start"
			label={m.history_sung_by()}
			items={[{ value: '', label: m.history_everyone() }, ...singers.map((singer) => ({ value: singer, label: singer }))]}
			value={who}
			onpick={(next) => (who = next)}
		/>
	{/if}

	{#if order === 'recent'}
		{#each days as day (day.day)}
			{@const label = dayLabel(day.at, now)}
			<section class="day" aria-label={label}>
				<header>
					<h3>{label}</h3>
					<span class="count">{m.library_song_count({ count: day.sung.length })}</span>
					<!-- A day is queued again whole, so the button is there only while everyone's songs show. -->
					{#if !who}
						<button class="btn ghost again" onclick={() => room?.send({ type: 'queueSung', ...dayRange(day.at) })}>
							<Repeat size={18} aria-hidden="true" /><span>{m.libpanel_queue_night()}</span>
						</button>
					{/if}
				</header>
				<div class="rows">
					{#each day.sung as entry (`${entry.at}:${songKey(entry.song)}`)}
						<SongRow song={entry.song} {actions} line={line(entry)}>
							{#snippet meta()}{#if entry.score !== undefined}<ScoreBadge score={entry.score} />{/if}{/snippet}
						</SongRow>
					{/each}
				</div>
			</section>
		{/each}
	{:else}
		<div class="rows">
			{#each top as item, index (songKey(item.song))}
				<SongRow song={item.song} {actions} number={index + 1} line={m.history_times({ artist: item.song.artist, count: item.times })}>
					{#snippet meta()}{#if item.best !== undefined}<ScoreBadge score={item.best} />{/if}{/snippet}
				</SongRow>
			{/each}
		</div>
	{/if}
{/if}

<style>
	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
	}
	.order {
		margin-inline-start: auto;
		min-width: 16rem;
	}
	.day {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.day + .day {
		margin-top: 10px;
	}
	header {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: var(--tap);
	}
	h3 {
		margin: 0;
		font-size: 1.05rem;
	}
	.count {
		flex: 1;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.again {
		flex: none;
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: 6px;
		container-type: inline-size;
	}
	.empty {
		color: var(--muted);
	}
	/* On a narrow screen the order bar takes its own row, and the day's button keeps its icon and its name for screen readers. */
	@media (max-width: 599px) {
		.bar > .btn {
			flex: 1;
		}
		.order {
			flex: 1 1 100%;
			min-width: 0;
		}
		.again span {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		.again {
			min-width: var(--tap);
			justify-content: center;
		}
	}
</style>
