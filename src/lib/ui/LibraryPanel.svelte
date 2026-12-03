<script lang="ts">
	// Admin "Favorites and past nights" card, from the approved mockup (Trevor, 2026-12-03).
	import type { LibraryMessage, LibraryView } from '#lib/core/library.ts';
	import type { SongPrep } from '#lib/core/prep.ts';
	import { songKey } from '#lib/core/library.ts';
	import type { Song } from '#lib/core/songs.ts';
	import { Check, ChevronDown, ChevronUp, Clock, LoaderCircle, Moon, Plus, Repeat, X } from '#lib/ui/icons.ts';
	import { joinNames, nightLabel, plural } from '#lib/ui/library-format.ts';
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
		<h2 id="library-title">Favorites and past nights</h2>
		<div class="tabs" role="group" aria-label="Show">
			<button class:selected={tab === 'favorites'} aria-pressed={tab === 'favorites'} onclick={() => (tab = 'favorites')}>Favorites</button>
			<button class:selected={tab === 'nights'} aria-pressed={tab === 'nights'} onclick={() => (tab = 'nights')}>Past nights</button>
		</div>
	</div>

	{#if !library}
		<p class="note">Loading…</p>
	{:else if tab === 'favorites'}
		<label class="prepare">
			<input type="checkbox" checked={library.prepareAhead} onchange={(event) => send({ type: 'prepareAhead', on: event.currentTarget.checked })} />
			<span class="text">
				<strong>Get favorites ready ahead of time</strong>
				<span>Songbird prepares them while it is open and nobody is singing, so they start right away at the party. About 7 minutes a song on a 4-core laptop.</span>
				{#if library.favorites.length}
					<span class="progress">{ready} of {library.favorites.length} ready</span>
				{/if}
			</span>
		</label>
		<ul>
			{#each library.favorites as favorite (songKey(favorite.song))}
				{@const status = prep[favorite.song.id]}
				<li>
					<SongArt song={favorite.song} size={40} radius={8} />
					<div class="ftext">
						<strong>{favorite.song.title}</strong>
						<span>{favorite.song.artist} · added by {favorite.by[0]}{favorite.by.length > 1 ? `, liked by ${joinNames(favorite.by.slice(1))}` : ''}</span>
					</div>
					{#if favorite.ready || status?.step === 'ready'}
						<span class="status ready"><Check size={16} aria-hidden="true" />Ready</span>
					{:else if status?.step === 'failed'}
						<span class="status failed" title={status.error}><X size={16} aria-hidden="true" />Could not prepare</span>
					{:else if status && status.step !== 'waiting'}
						<span class="status busy"><LoaderCircle size={16} aria-hidden="true" />Preparing</span>
					{:else}
						<span class="status"><Clock size={16} aria-hidden="true" />{library.prepareAhead ? 'Waiting' : 'Not ready'}</span>
					{/if}
					<button class="btn ghost" onclick={() => onqueue(favorite.song, favorite.by[0])} aria-label="Queue {favorite.song.title}">
						<Plus size={16} aria-hidden="true" />Queue
					</button>
					<button
						class="btn ghost icon remove"
						aria-label="Remove {favorite.song.title} from favorites for everyone"
						onclick={() => send({ type: 'unfavorite', key: songKey(favorite.song) })}
					>
						<X size={16} aria-hidden="true" />
					</button>
				</li>
			{:else}
				<li class="empty">No favorites yet. Guests tap the heart on a song to add it.</li>
			{/each}
		</ul>
	{:else}
		<div class="recapbar">
			{#if library.recap}
				<span>The night's recap is on the TV and phones.</span>
				<button class="btn" onclick={() => send({ type: 'recap', on: false })}>Hide recap</button>
			{:else}
				<span>Show the recap on the TV and phones now, or it shows by itself after a quiet hour.</span>
				<button class="btn" disabled={!library.nights.length} onclick={() => send({ type: 'recap', on: true })}>
					<Moon size={16} aria-hidden="true" />End the night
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
							<span>{plural(night.sung.length, 'song')} · {joinNames(singersOfNight(night))}</span>
						</div>
						<button class="btn primary" onclick={() => send({ type: 'queueNight', nightId: night.id })}>
							<Repeat size={16} aria-hidden="true" />Queue this night again
						</button>
						<button
							class="btn ghost icon"
							aria-expanded={expanded}
							aria-label={expanded ? 'Hide songs' : 'Show songs'}
							onclick={() => (open = expanded ? null : night.id)}
						>
							{#if expanded}<ChevronUp size={18} aria-hidden="true" />{:else}<ChevronDown size={18} aria-hidden="true" />{/if}
						</button>
					</div>
					{#if expanded}
						<ol class="sung">
							{#each [...night.sung].reverse() as entry, index (`${entry.at}-${index}`)}
								<li>{entry.song.title} · {entry.song.artist} · {joinNames(entry.singers)}</li>
							{/each}
						</ol>
					{/if}
				</li>
			{:else}
				<li class="empty">Nights show up here once songs have been sung.</li>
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
		font-size: 1.25rem;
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
		color: #7bffb0;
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
		color: #7bffb0;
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
