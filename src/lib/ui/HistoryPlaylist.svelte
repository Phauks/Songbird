<script lang="ts">
	// History as a playlist (approved "Sung songs and History" mockup, Trevor 2026-12-05:
	// https://claude.ai/artifact/7FGzwj6FpYSkRmaGGDy1pD; "History should be like a playlist, very
	// engageable"). Under the page's header (LibraryPlace.svelte): Queue one at random, Recent or
	// Most sung, and chips for one singer's songs. Recent groups the songs by session, each with
	// Queue again; Most sung ranks them. Every song is a song row like search: preview, song page,
	// heart, + and "...". The rules are in core/songs/history.ts.
	import type { NightView } from '#lib/core/songs/library.ts';
	import { historySessions, historySingers, mostSung, randomHistorySong } from '#lib/core/songs/history.ts';
	import type { SongActions } from '#lib/client/song-actions.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SongRow from '#lib/ui/SongRow.svelte';
	import ScoreBadge from '#lib/ui/ScoreBadge.svelte';
	import { joinNames, nightLabel } from '#lib/ui/library-format.ts';
	import { ChevronDown, ChevronUp, Repeat, Shuffle } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let {
		nights,
		now,
		actions,
		onqueuesession
	}: {
		/** Every session, newest first (LibraryView.nights). */
		nights: NightView[];
		now: number;
		actions: SongActions;
		/** Queues a session's songs again. */
		onqueuesession: (nightId: string) => void;
	} = $props();

	/** Songs shown in a session before Show more. */
	const SESSION_ROWS = 4;
	/** Songs shown in Most sung before Show more. */
	const TOP_ROWS = 20;

	let order = $state<'recent' | 'most'>('recent');
	/** One singer's songs, or everyone's when empty. */
	let who = $state('');
	/** Sessions opened past their first few songs, and whether Most sung shows everything. */
	let opened = $state<string[]>([]);
	let allTop = $state(false);

	const singers = $derived(historySingers(nights));
	const name = $derived(who || null);
	const sessions = $derived(historySessions(nights, name));
	const top = $derived(order === 'most' ? mostSung(nights, name) : []);

	// A singer who is no longer in History goes back to everyone.
	$effect(() => {
		if (who && !singers.some((singer) => singer === who)) who = '';
	});

	function queueRandom() {
		const song = randomHistorySong(nights, name);
		if (song) actions.add(song);
	}

	function sessionSingers(night: NightView): string {
		return joinNames(historySingers([night]));
	}
</script>

{#snippet more(hidden: number, open: boolean, toggle: () => void)}
	{#if hidden > 0 || open}
		<button class="btn ghost fold" aria-expanded={open} onclick={toggle}>
			{#if open}<ChevronUp size={18} aria-hidden="true" />{m.common_show_less()}{:else}<ChevronDown size={18} aria-hidden="true" />{m.history_more_songs({ count: hidden })}{/if}
		</button>
	{/if}
{/snippet}

{#if !nights.some((night) => night.sung.length)}
	<p class="empty">{m.history_empty()}</p>
{:else}
	<div class="bar">
		<button class="btn primary" onclick={queueRandom}><Shuffle size={18} aria-hidden="true" />{m.library_queue_random()}</button>
		<div class="order">
			<Choices
				look="segments"
				label={m.history_order()}
				items={[
					{ value: 'recent', label: m.history_recent() },
					{ value: 'most', label: m.history_most_sung() }
				]}
				value={order}
				onpick={(next) => (order = next as 'recent' | 'most')}
			/>
		</div>
	</div>
	{#if singers.length > 1}
		<div class="people">
			<Choices
				look="chips"
				align="start"
				label={m.history_sung_by()}
				items={[{ value: '', label: m.library_everyone() }, ...singers.map((singer) => ({ value: singer, label: singer }))]}
				value={who}
				onpick={(next) => (who = String(next))}
			/>
		</div>
	{/if}

	{#if order === 'recent'}
		{#each sessions as night (night.id)}
			{@const open = opened.includes(night.id)}
			{@const label = nightLabel(night, now)}
			<section class="session" aria-label={label}>
				<div class="shead">
					<div class="words">
						<h3>{label}</h3>
						<span
							>{historySingers([night]).length
								? m.libpanel_night_summary({ songs: m.library_song_count({ count: night.sung.length }), names: sessionSingers(night) })
								: m.library_song_count({ count: night.sung.length })}</span
						>
					</div>
					<button class="btn" aria-label={m.history_queue_again_label({ session: label })} onclick={() => onqueuesession(night.id)}
						><Repeat size={16} aria-hidden="true" /><span class="again">{m.history_queue_again()}</span></button
					>
				</div>
				<div class="rows">
					{#each open ? night.sung : night.sung.slice(0, SESSION_ROWS) as entry, index (`${entry.at}-${index}`)}
						<SongRow song={entry.song} {actions} line={entry.singers.length ? m.admin_song_line({ artist: entry.song.artist, singers: joinNames(entry.singers) }) : entry.song.artist}>
							{#snippet meta()}{#if entry.score !== undefined}<ScoreBadge score={entry.score} />{/if}{/snippet}
						</SongRow>
					{/each}
				</div>
				{@render more(night.sung.length - SESSION_ROWS, open, () => (opened = open ? opened.filter((id) => id !== night.id) : [...opened, night.id]))}
			</section>
		{/each}
	{:else}
		<div class="rows">
			{#each allTop ? top : top.slice(0, TOP_ROWS) as item, index (item.song.id)}
				<SongRow song={item.song} {actions} number={index + 1} line={m.history_times({ artist: item.song.artist, count: item.times })}>
					{#snippet meta()}{#if item.best !== undefined}<ScoreBadge score={item.best} />{/if}{/snippet}
				</SongRow>
			{/each}
		</div>
		{@render more(top.length - TOP_ROWS, allTop, () => (allTop = !allTop))}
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
	.session {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.shead {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 6px 0;
	}
	.words {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	h3 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.15rem;
	}
	.words span {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.fold {
		align-self: flex-start;
		color: var(--pink);
	}
	.empty {
		color: var(--muted);
	}
	/* Narrow: the order bar takes the row under Queue one at random, Queue again is just its icon. */
	@media (max-width: 899px) {
		.bar > .btn {
			flex: 1;
		}
		.order {
			flex: 1 1 100%;
			min-width: 0;
		}
		.again {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
		.shead .btn {
			width: var(--tap);
			padding: 0;
			justify-content: center;
		}
	}
</style>
