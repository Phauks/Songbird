<script lang="ts">
	// Admin's "Song facts" card, from the approved song facts mockup (2026-12-03): where facts
	// show, how often they change, which sources fill them, and the facts for the current song
	// with a Hide button for any that are wrong or unwanted.
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { FACT_INTERVALS, FACT_KIND_LABELS, type FactSettings, type FactSource } from '#lib/core/facts.ts';
	import type { RoomState } from '#lib/core/queue.ts';
	import { SongFacts } from '#lib/client/facts.svelte.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';

	let { room, live, hostKey }: { room: RoomConnection | null; live: RoomState; hostKey: string } = $props();

	const SOURCES: { id: FactSource; name: string; detail: string }[] = [
		{ id: 'musicbrainz', name: 'MusicBrainz', detail: 'Finds the song, writers and first release · no key' },
		{ id: 'wikipedia', name: 'Wikipedia', detail: 'The story behind the song · no key' },
		{ id: 'wikidata', name: 'Wikidata', detail: 'Release, producers, chart peaks, awards · no key' }
	];
	const STRIP: [FactSettings['strip'], string][] = [
		['off', 'Off'],
		['intro', 'Song intros'],
		['always', 'Whole song']
	];

	const settings = $derived(live.facts);
	const hidden = $derived(new Set(live.hiddenFacts));
	const target = $derived(live.nowPlaying ?? live.queue[0] ?? null);
	const songFacts = new SongFacts();
	$effect(() => void songFacts.load(target?.song.id ?? null));

	function set(facts: Partial<FactSettings>) {
		room?.send({ type: 'factSettings', facts });
	}

	function fetchedText(at: number | null): string {
		if (!at) return 'not saved yet';
		const date = new Date(at);
		return `saved ${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · works offline`;
	}
</script>

<section class="card facts" aria-labelledby="facts-title">
	<h2 id="facts-title">Song facts</h2>

	<div class="part">
		<span class="note">Fact strip on the TV</span>
		<div class="group" role="group" aria-label="When the fact strip shows">
			{#each STRIP as [value, label] (value)}
				<button class="btn ghost" class:selected={settings.strip === value} aria-pressed={settings.strip === value} onclick={() => set({ strip: value })}>{label}</button>
			{/each}
		</div>
		<span class="note">Song intros means the first 30 seconds, until lyric timing can find the instrumental breaks.</span>
	</div>

	<label class="check"><input type="checkbox" checked={settings.betweenSongs} onchange={(event) => set({ betweenSongs: event.currentTarget.checked })} /> Fact cards between songs</label>
	<label class="check"><input type="checkbox" checked={settings.idleChannel} onchange={(event) => set({ idleChannel: event.currentTarget.checked })} /> Facts channel when the queue is empty</label>
	<label class="check"><input type="checkbox" checked={settings.phone} onchange={(event) => set({ phone: event.currentTarget.checked })} /> About this song on phones</label>
	<label class="check muted"><input type="checkbox" disabled checked={false} /> Lyric notes beside the line (needs Genius and lyric timing, coming later)</label>

	<div class="part">
		<span class="note">New fact every</span>
		<div class="group" role="group" aria-label="New fact every">
			{#each FACT_INTERVALS as seconds (seconds)}
				<button class="btn ghost" class:selected={settings.interval === seconds} aria-pressed={settings.interval === seconds} onclick={() => set({ interval: seconds })}>
					{seconds < 120 ? `${seconds} s` : '2 min'}
				</button>
			{/each}
		</div>
	</div>

	<div class="part">
		<h3>Sources</h3>
		{#each SOURCES as source (source.id)}
			<label class="source">
				<input type="checkbox" checked={settings.sources[source.id]} onchange={(event) => set({ sources: { [source.id]: event.currentTarget.checked } as FactSettings['sources'] })} />
				<span><strong>{source.name}</strong><span class="note">{source.detail}</span></span>
			</label>
		{/each}
		<span class="note">Genius, Last.fm and TheAudioDB come later. Facts already saved stay until you refresh them.</span>
	</div>

	{#if target}
		<div class="part">
			<div class="songhead">
				<div>
					<h3>Facts for {target.song.title}</h3>
					<span class="note">{songFacts.facts.length} facts · {fetchedText(songFacts.fetchedAt)}</span>
				</div>
				<button class="btn" disabled={songFacts.loading} onclick={() => songFacts.refresh(hostKey)}>
					<RefreshCw size={16} aria-hidden="true" />{songFacts.loading ? 'Looking up…' : 'Refresh facts'}
				</button>
			</div>
			<ul>
				{#each songFacts.facts as fact (fact.id)}
					{@const isHidden = hidden.has(fact.id)}
					<li class:hidden={isHidden}>
						<span class="kind">{FACT_KIND_LABELS[fact.kind]}</span>
						<span class="text">{fact.text}<span class="note">{fact.sourceName}{fact.license ? ` · ${fact.license}` : ''}</span></span>
						<button
							class="btn ghost"
							aria-pressed={isHidden}
							onclick={() => room?.send({ type: 'hideFact', factId: fact.id, hidden: !isHidden })}
						>
							{#if isHidden}<Eye size={16} aria-hidden="true" />Show{:else}<EyeOff size={16} aria-hidden="true" />Hide{/if}
						</button>
					</li>
				{:else}
					<li class="empty note">{songFacts.loading ? 'Looking up facts…' : 'No facts found for this song.'}</li>
				{/each}
			</ul>
		</div>
	{/if}
</section>

<style>
	.facts {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.25rem;
	}
	h3 {
		margin: 0;
		font-family: var(--font-display);
		font-size: 1.05rem;
	}
	.part {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		margin-top: 0.4rem;
	}
	.group {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.note {
		color: var(--muted);
		font-size: 0.85rem;
	}
	.check,
	.source {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.check input,
	.source input {
		width: 1.25rem;
		height: 1.25rem;
		accent-color: var(--accent);
	}
	.check.muted {
		color: var(--faint);
	}
	.source {
		padding: 0.5rem 0.6rem;
		border-radius: 0.8rem;
		background: var(--surface-2);
	}
	.source > span {
		display: flex;
		flex-direction: column;
	}
	.songhead {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.songhead > div {
		display: flex;
		flex-direction: column;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}
	li {
		display: grid;
		grid-template-columns: 1fr auto;
		align-items: start;
		gap: 0.4rem 0.75rem;
		padding: 0.75rem;
		border-radius: 0.8rem;
		background: var(--surface-2);
	}
	li.hidden .text {
		color: var(--faint);
		text-decoration: line-through;
	}
	li.empty {
		display: block;
	}
	.kind {
		grid-column: 1;
		justify-self: start;
		padding: 0.2rem 0.5rem;
		border-radius: 0.4rem;
		background: var(--surface-3);
		color: var(--gold);
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-align: center;
	}
	.text {
		grid-column: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	li .btn {
		grid-column: 2;
		grid-row: 1 / span 2;
	}
</style>
