<script lang="ts">
	// The host's "Liked songs" and "History" cards, from the approved mockup (Trevor, 2026-12-03). They
	// were one card with two tabs; the approved top search mockup (Trevor 2026-12-04) made them two
	// cards in Songs, with "Favorites" renamed "Liked songs" and "Past nights" renamed "History".
	import type { LibraryMessage, LibraryView } from '#lib/core/songs/library.ts';
	import CardTitle from '#lib/ui/kit/CardTitle.svelte';
	import type { SongPrep } from '#lib/core/prep/prep.ts';
	import { songKey } from '#lib/core/songs/library.ts';
	import type { Song } from '#lib/core/songs/songs.ts';
	import { Check, ChevronDown, ChevronUp, Clock, LoaderCircle, Plus, Repeat, Trophy, X } from '#lib/ui/icons.ts';
	import { joinNames, nightLabel } from '#lib/ui/library-format.ts';
	import { prepFailure } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';
	import SongArt from '#lib/ui/SongArt.svelte';

	let {
		show,
		library,
		prep = {},
		now,
		send,
		onqueue
	}: {
		/** Which card this is. */
		show: 'liked' | 'history';
		library: LibraryView | null;
		/** Song preparation status by song id, to show "Preparing" and "Could not prepare". */
		prep?: Record<string, SongPrep>;
		now: number;
		send: (message: LibraryMessage) => void;
		/** Queues a favorite, sung by whoever added it; the host can change singers in the queue. */
		onqueue: (song: Song, singer: string) => void;
	} = $props();

	let open = $state<string | null>(null);
	const titleId = $props.id();

	const ready = $derived(library?.favorites.filter((favorite) => favorite.ready).length ?? 0);

	/** Liked songs shown for one person who added them, or everyone's when null. */
	let only = $state<string | null>(null);
	const likers = $derived.by(() => {
		const names: string[] = [];
		for (const favorite of library?.favorites ?? [])
			for (const name of favorite.by) if (!names.some((other) => other.toLowerCase() === name.toLowerCase())) names.push(name);
		return names;
	});
	const shown = $derived(
		only === null ? (library?.favorites ?? []) : (library?.favorites ?? []).filter((favorite) => favorite.by.some((name) => name.toLowerCase() === only?.toLowerCase()))
	);
	$effect(() => {
		if (only !== null && !likers.some((name) => name.toLowerCase() === only?.toLowerCase())) only = null;
	});

	function singersOfNight(night: LibraryView['nights'][number]): string[] {
		const names: string[] = [];
		for (const entry of [...night.sung].reverse())
			for (const singer of entry.singers) if (!names.some((name) => name.toLowerCase() === singer.toLowerCase())) names.push(singer);
		return names;
	}
</script>

<section class="card library" aria-labelledby={titleId}>
	<CardTitle id={titleId}>{show === 'liked' ? m.libpanel_favorites_title() : m.libpanel_history_title()}</CardTitle>

	{#if !library}
		<p class="note">{m.library_loading()}</p>
	{:else if show === 'liked'}
		<label class="prepare">
			<input type="checkbox" checked={library.prepareAhead} onchange={(event) => send({ type: 'prepareAhead', on: event.currentTarget.checked })} />
			<span class="text">
				<strong>{m.libpanel_prepare_title()}</strong>
				<span>{m.libpanel_prepare_note()}</span>
				{#if library.favorites.length}
					<span class="progress">{m.libpanel_ready_count({ ready, total: library.favorites.length })}</span>
				{/if}
			</span>
		</label>
		{#if likers.length > 1}
			<div class="chips" role="group" aria-label={m.libpanel_filter_label()}>
				<button class="chip" class:selected={only === null} aria-pressed={only === null} onclick={() => (only = null)}>{m.libpanel_everyone()}</button>
				{#each likers as name (name)}
					<button class="chip" class:selected={only === name} aria-pressed={only === name} onclick={() => (only = name)} dir="auto">{name}</button>
				{/each}
			</div>
		{/if}
		<ul>
			{#each shown as favorite (songKey(favorite.song))}
				{@const status = prep[favorite.song.id]}
				<li>
					<SongArt song={favorite.song} size={40} radius={8} />
					<div class="ftext">
						<strong dir="auto">{favorite.song.title}</strong>
						<span dir="auto"
							>{favorite.by.length > 1
								? m.libpanel_added_liked({ artist: favorite.song.artist, name: favorite.by[0], names: joinNames(favorite.by.slice(1)) })
								: m.libpanel_added_by({ artist: favorite.song.artist, name: favorite.by[0] })}</span
						>
					</div>
					{#if favorite.ready || status?.step === 'ready'}
						<span class="status ready"><Check size={16} aria-hidden="true" />{m.libpanel_ready()}</span>
					{:else if status?.step === 'failed'}
						<span class="status failed" title={prepFailure(status)}><X size={16} aria-hidden="true" />{m.libpanel_failed()}</span>
					{:else if status && status.step !== 'waiting'}
						<span class="status busy"><LoaderCircle size={16} aria-hidden="true" />{m.libpanel_preparing()}</span>
					{:else}
						<span class="status"><Clock size={16} aria-hidden="true" />{library.prepareAhead ? m.libpanel_waiting() : m.libpanel_not_ready()}</span>
					{/if}
					<button class="btn ghost" onclick={() => onqueue(favorite.song, favorite.by[0])} aria-label={m.libpanel_queue_label({ title: favorite.song.title })}>
						<Plus size={16} aria-hidden="true" />{m.libpanel_queue()}
					</button>
					<button
						class="btn ghost icon remove"
						aria-label={m.libpanel_remove_label({ title: favorite.song.title })}
						onclick={() => send({ type: 'unfavorite', key: songKey(favorite.song) })}
					>
						<X size={16} aria-hidden="true" />
					</button>
				</li>
			{:else}
				<li class="empty">{m.libpanel_no_favorites()}</li>
			{/each}
		</ul>
	{:else}
		<div class="recapbar">
			{#if library.recap}
				<span>{m.libpanel_recap_showing()}</span>
				<button class="btn" onclick={() => send({ type: 'recap', on: false })}>{m.libpanel_hide_recap()}</button>
			{:else}
				<span>{m.libpanel_recap_hint()}</span>
				<button class="btn" disabled={!library.nights.length} onclick={() => send({ type: 'recap', on: true })}>
					<Trophy size={16} aria-hidden="true" />{m.libpanel_end_night()}
				</button>
			{/if}
		</div>
		<ul class="nights">
			{#each library.nights as night (night.id)}
				{@const expanded = open === night.id}
				<li>
					<div class="nhead">
						<div class="ftext">
							<strong>{nightLabel(night, now)}</strong>
							<span>{m.libpanel_night_summary({ songs: m.library_song_count({ count: night.sung.length }), names: joinNames(singersOfNight(night)) })}</span>
						</div>
						<button class="btn primary" onclick={() => send({ type: 'queueNight', nightId: night.id })}>
							<Repeat size={16} aria-hidden="true" />{m.libpanel_queue_night()}
						</button>
						<button
							class="btn ghost icon"
							aria-expanded={expanded}
							aria-label={expanded ? m.libpanel_hide_songs() : m.libpanel_show_songs()}
							onclick={() => (open = expanded ? null : night.id)}
						>
							{#if expanded}<ChevronUp size={18} aria-hidden="true" />{:else}<ChevronDown size={18} aria-hidden="true" />{/if}
						</button>
					</div>
					{#if expanded}
						<ol class="sung">
							{#each [...night.sung].reverse() as entry, index (`${entry.at}-${index}`)}
								<li dir="auto">{m.libpanel_sung_line({ title: entry.song.title, artist: entry.song.artist, names: joinNames(entry.singers) })}</li>
							{/each}
						</ol>
					{/if}
				</li>
			{:else}
				<li class="empty">{m.libpanel_no_nights()}</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	.library {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		min-height: var(--tap);
	}
	.prepare {
		display: flex;
		gap: 12px;
		align-items: flex-start;
		padding: 12px 14px;
		border-radius: 12px;
		background: var(--surface-2);
		cursor: pointer;
	}
	.prepare input {
		width: 22px;
		height: 22px;
		margin: 2px 0 0;
		flex: none;
	}
	.text {
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.text span {
		font-size: 13px;
		color: var(--muted);
	}
	.text .progress {
		color: var(--good);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	ul > li {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 8px 10px;
		border-radius: 12px;
		background: var(--surface-2);
	}
	.ftext {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
	}
	.ftext strong {
		font-size: 15px;
	}
	.ftext span {
		font-size: 13px;
		color: var(--muted);
	}
	.status {
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-size: 13px;
		color: var(--muted);
	}
	.status.ready {
		color: var(--good);
	}
	.status.busy {
		color: var(--gold);
	}
	.status.failed {
		color: var(--danger);
	}
	.remove {
		color: var(--danger);
	}
	.recapbar {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}
	.recapbar span {
		flex: 1;
		min-width: 200px;
		font-size: 14px;
		color: var(--muted);
	}
	.nights > li {
		flex-direction: column;
		align-items: stretch;
		padding: 12px 14px;
	}
	.nhead {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}
	.sung {
		margin: 0;
		padding-left: 22px;
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 14px;
		color: var(--text-soft);
	}
	.empty {
		color: var(--muted);
		background: none !important;
	}
	.note {
		margin: 0;
		color: var(--muted);
	}
</style>
