<script lang="ts">
	// Admin's "Song facts" card, from the approved song facts mockup (2026-12-03): where facts
	// show, how often they change, which sources fill them, and the facts for the current song
	// with a Hide button for any that are wrong or unwanted.
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { FACT_INTERVALS, type FactSettings, type FactSource } from '#lib/core/facts.ts';
	import { factKindWords, factText } from '#lib/client/words.ts';
	import type { RoomState } from '#lib/core/queue.ts';
	import { SongFacts } from '#lib/client/facts.svelte.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { language } from '#lib/client/language.svelte.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live, hostKey }: { room: RoomConnection | null; live: RoomState; hostKey: string } = $props();

	const SOURCES: { id: FactSource; name: string; detail: () => string }[] = [
		{ id: 'musicbrainz', name: 'MusicBrainz', detail: m.facts_source_musicbrainz },
		{ id: 'wikipedia', name: 'Wikipedia', detail: m.facts_source_wikipedia },
		{ id: 'wikidata', name: 'Wikidata', detail: m.facts_source_wikidata }
	];
	const STRIP: [FactSettings['strip'], () => string][] = [
		['off', m.facts_strip_off],
		['intro', m.facts_strip_intro],
		['always', m.facts_strip_always]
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
		if (!at) return m.facts_not_saved();
		return m.facts_saved_on({ date: new Date(at).toLocaleDateString(language(), { month: 'short', day: 'numeric' }) });
	}
</script>

<section class="card facts" aria-labelledby="facts-title">
	<h2 id="facts-title">{m.facts_title()}</h2>

	<div class="part">
		<span class="note">{m.facts_strip_title()}</span>
		<div class="group" role="group" aria-label={m.facts_strip_label()}>
			{#each STRIP as [value, label] (value)}
				<button class="btn ghost" class:selected={settings.strip === value} aria-pressed={settings.strip === value} onclick={() => set({ strip: value })}>{label()}</button>
			{/each}
		</div>
		<span class="note">{m.facts_strip_note()}</span>
	</div>

	<label class="check"><input type="checkbox" checked={settings.betweenSongs} onchange={(event) => set({ betweenSongs: event.currentTarget.checked })} /> {m.facts_between_songs()}</label>
	<label class="check"><input type="checkbox" checked={settings.idleChannel} onchange={(event) => set({ idleChannel: event.currentTarget.checked })} /> {m.facts_idle_channel()}</label>
	<label class="check"><input type="checkbox" checked={settings.phone} onchange={(event) => set({ phone: event.currentTarget.checked })} /> {m.facts_on_phones()}</label>
	<label class="check muted"><input type="checkbox" disabled checked={false} /> {m.facts_lyric_notes()}</label>

	<div class="part">
		<span class="note">{m.facts_interval()}</span>
		<div class="group" role="group" aria-label={m.facts_interval()}>
			{#each FACT_INTERVALS as seconds (seconds)}
				<button class="btn ghost" class:selected={settings.interval === seconds} aria-pressed={settings.interval === seconds} onclick={() => set({ interval: seconds })}>
					{seconds < 120 ? m.facts_seconds({ seconds }) : m.facts_minutes({ minutes: Math.round(seconds / 60) })}
				</button>
			{/each}
		</div>
	</div>

	<div class="part">
		<h3>{m.facts_sources()}</h3>
		{#each SOURCES as source (source.id)}
			<label class="source">
				<input type="checkbox" checked={settings.sources[source.id]} onchange={(event) => set({ sources: { [source.id]: event.currentTarget.checked } as FactSettings['sources'] })} />
				<span><strong>{source.name}</strong><span class="note">{source.detail()}</span></span>
			</label>
		{/each}
		<span class="note">{m.facts_sources_note()}</span>
	</div>

	{#if target}
		<div class="part">
			<div class="songhead">
				<div>
					<h3 dir="auto">{m.facts_for_song({ title: target.song.title })}</h3>
					<span class="note">{m.facts_count({ count: songFacts.facts.length, saved: fetchedText(songFacts.fetchedAt) })}</span>
				</div>
				<button class="btn" disabled={songFacts.loading} onclick={() => songFacts.refresh(hostKey)}>
					<RefreshCw size={16} aria-hidden="true" />{songFacts.loading ? m.facts_looking_up() : m.facts_refresh()}
				</button>
			</div>
			<ul>
				{#each songFacts.facts as fact (fact.id)}
					{@const isHidden = hidden.has(fact.id)}
					<li class:hidden={isHidden}>
						<span class="kind">{factKindWords(fact.kind)}</span>
						<span class="text">{factText(fact)}<span class="note">{fact.license ? m.facts_source_license({ source: fact.sourceName, license: fact.license }) : fact.sourceName}</span></span>
						<button
							class="btn ghost"
							aria-pressed={isHidden}
							onclick={() => room?.send({ type: 'hideFact', factId: fact.id, hidden: !isHidden })}
						>
							{#if isHidden}<Eye size={16} aria-hidden="true" />{m.facts_show()}{:else}<EyeOff size={16} aria-hidden="true" />{m.facts_hide()}{/if}
						</button>
					</li>
				{:else}
					<li class="empty note">{songFacts.loading ? m.facts_looking_up_facts() : m.facts_none()}</li>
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
		text-transform: uppercase;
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
