<script lang="ts">
	// Admin "Favorites and past nights" card, from the approved mockup (Trevor, 2026-12-03).
	import type { LibraryMessage, LibraryView } from '#lib/core/library.ts';
	import type { SongPrep } from '#lib/core/prep.ts';
	import { songKey } from '#lib/core/library.ts';
	import type { Song } from '#lib/core/songs.ts';
	import { Check, ChevronDown, ChevronUp, Clock, LoaderCircle, Moon, Plus, Repeat, X } from '#lib/ui/icons.ts';
	import { joinNames, nightLabel } from '#lib/ui/library-format.ts';
	import { prepFailure } from '#lib/client/words.ts';
	import { m } from '#lib/paraglide/messages.js';
	import SongArt from '#lib/ui/SongArt.svelte';

	let {
		library,
		prep = {},
		now,
		send,
		onqueue
	}: {
		library: LibraryView | null;
		/** Song preparation status by song id, to show "Preparing" and "Could not prepare". */
		prep?: Record<string, SongPrep>;
		now: number;
		send: (message: LibraryMessage) => void;
		/** Queues a favorite, sung by whoever added it; the host can change singers in the queue. */
		onqueue: (song: Song, singer: string) => void;
	} = $props();

	let tab = $state<'favorites' | 'nights'>('favorites');
	let open = $state<string | null>(null);

	const ready = $derived(library?.favorites.filter((favorite) => favorite.ready).length ?? 0);

	function singersOfNight(night: LibraryView['nights'][number]): string[] {
		const names: string[] = [];
		for (const entry of [...night.sung].reverse())
			for (const singer of entry.singers) if (!names.some((name) => name.toLowerCase() === singer.toLowerCase())) names.push(singer);
		return names;
	}
</script>

<section class="card library" aria-labelledby="library-title">
	<div class="head">
		<h2 id="library-title">{m.libpanel_title()}</h2>
		<div class="tabs" role="group" aria-label={m.libpanel_show()}>
			<button class:selected={tab === 'favorites'} aria-pressed={tab === 'favorites'} onclick={() => (tab = 'favorites')}>{m.libpanel_tab_favorites()}</button>
			<button class:selected={tab === 'nights'} aria-pressed={tab === 'nights'} onclick={() => (tab = 'nights')}>{m.libpanel_tab_nights()}</button>
		</div>
	</div>

	{#if !library}
		<p class="note">{m.library_loading()}</p>
	{:else if tab === 'favorites'}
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
		<ul>
			{#each library.favorites as favorite (songKey(favorite.song))}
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
					<Moon size={16} aria-hidden="true" />{m.libpanel_end_night()}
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
	.head {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}
	h2 {
		margin: 0;
		flex: 1;
		font-family: var(--font-display);
		font-size: var(--text-title);
	}
	.tabs {
		display: flex;
		gap: 6px;
		padding: 3px;
		border-radius: 12px;
		border: 1px solid var(--border);
		background: var(--bg);
	}
	.tabs button {
		min-height: var(--tap);
		padding: 0 14px;
		border: none;
		border-radius: 9px;
		background: transparent;
		color: var(--muted);
	}
	.tabs button.selected {
		background: var(--accent-soft);
		color: var(--pink);
		font-weight: 700;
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
		accent-color: var(--accent);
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
