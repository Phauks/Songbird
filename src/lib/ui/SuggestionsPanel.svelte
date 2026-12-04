<script lang="ts">
	// Admin's "Suggestions" card, from the approved Admin Suggestions mockup (Trevor, 2026-12-03):
	// which lists phones get, the largest key change, how long voices are kept, outside sources,
	// songs to prepare ahead and each singer's voice with Forget.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { KEY_SHIFTS, type PrepareView, type SuggestSettings } from '#lib/core/suggest/messages.ts';
	import { m } from '#lib/paraglide/messages.js';
	import SongArt from '#lib/ui/SongArt.svelte';
	import { voiceLine } from '#lib/ui/suggest-format.ts';
	import { joinNames } from '#lib/ui/library-format.ts';

	let { room }: { room: RoomConnection | null } = $props();

	$effect(() => {
		if (room?.connected) room.send({ type: 'suggestAdmin' });
	});

	const view = $derived(room?.suggestAdmin ?? null);
	const settings = $derived(view?.settings ?? null);
	let key = $state('');

	function set(change: Partial<SuggestSettings>) {
		room?.send({ type: 'suggestSettings', settings: change });
	}

	function saveKey(event: SubmitEvent) {
		event.preventDefault();
		room?.send({ type: 'lastfmKey', key: key.trim() });
		key = '';
	}

	function why(p: PrepareView): string {
		switch (p.why.kind) {
			case 'suggested':
				return m.admin_suggest_why_to({ names: joinNames(p.why.to) });
			case 'popular':
				return m.admin_suggest_why_popular();
			case 'similar':
				return m.admin_suggest_why_similar({ artist: p.why.artist });
		}
	}

	const SOURCES = [
		{ id: 'listenbrainz', name: () => m.admin_suggest_lb(), detail: () => m.admin_suggest_lb_detail() },
		{ id: 'wikidata', name: () => m.admin_suggest_wd(), detail: () => m.admin_suggest_wd_detail() },
		{ id: 'lastfm', name: () => m.admin_suggest_lfm(), detail: () => m.admin_suggest_lfm_detail() }
	] as const;
</script>

<section class="card suggest" aria-labelledby="suggest-title">
	<h2 id="suggest-title">{m.admin_tab_suggestions()}</h2>
	{#if !settings || !view}
		<p class="note">{m.library_loading()}</p>
	{:else}
		<div class="part">
			<h3>{m.admin_suggest_phones()}</h3>
			<label class="check"><input type="checkbox" checked={settings.fits} onchange={(e) => set({ fits: e.currentTarget.checked })} /> {m.admin_suggest_fits()}</label>
			<label class="check"><input type="checkbox" checked={settings.taste} onchange={(e) => set({ taste: e.currentTarget.checked })} /> {m.admin_suggest_taste()}</label>
			<label class="check"><input type="checkbox" checked={settings.rangeCheck} onchange={(e) => set({ rangeCheck: e.currentTarget.checked })} /> {m.admin_suggest_range()}</label>

			<span class="note">{m.admin_suggest_keys()}</span>
			<div class="group" role="group" aria-label={m.admin_suggest_keys()}>
				{#each KEY_SHIFTS as keys (keys)}
					<button class="btn ghost" class:selected={settings.maxKeyShift === keys} aria-pressed={settings.maxKeyShift === keys} onclick={() => set({ maxKeyShift: keys })}>
						{keys ? m.admin_suggest_keys_n({ keys }) : m.admin_suggest_keys_none()}
					</button>
				{/each}
			</div>
			<span class="note">{m.admin_suggest_keys_note()}</span>

			<span class="note">{m.admin_suggest_remember()}</span>
			<div class="group" role="group" aria-label={m.admin_suggest_remember()}>
				<button class="btn ghost" class:selected={settings.remember === 'night'} aria-pressed={settings.remember === 'night'} onclick={() => set({ remember: 'night' })}>{m.admin_suggest_tonight()}</button>
				<button class="btn ghost" class:selected={settings.remember === 'always'} aria-pressed={settings.remember === 'always'} onclick={() => set({ remember: 'always' })}>{m.admin_suggest_always()}</button>
			</div>
		</div>

		<div class="part">
			<h3>{m.admin_suggest_sources()}</h3>
			{#each SOURCES as source (source.id)}
				<div class="source">
					<label>
						<input type="checkbox" checked={settings[source.id]} onchange={(e) => set({ [source.id]: e.currentTarget.checked })} />
						<span><strong>{source.name()}</strong><span class="note">{source.detail()}</span></span>
					</label>
					{#if source.id === 'lastfm'}
						{#if view.lastfmKeySet}
							<span class="keyset">
								<span class="note">{m.admin_suggest_lfm_saved()}</span>
								<button class="btn ghost" onclick={() => room?.send({ type: 'lastfmKey', key: '' })}>{m.admin_suggest_lfm_clear()}</button>
							</span>
						{:else}
							<form class="key" onsubmit={saveKey}>
								<label>
									<span class="note">{m.admin_suggest_lfm_key()}</span>
									<input type="password" bind:value={key} autocomplete="off" spellcheck="false" placeholder={m.admin_suggest_lfm_paste()} />
								</label>
								<button class="btn" type="submit" disabled={!/^[0-9a-f]{32}$/i.test(key.trim())}>{m.common_save()}</button>
							</form>
						{/if}
					{/if}
				</div>
			{/each}
			<span class="note">{m.admin_suggest_privacy()}</span>
		</div>

		<div class="part">
			<div class="head">
				<div>
					<h3>{m.admin_suggest_prepare()}</h3>
					<span class="note">{m.admin_suggest_prepare_note()}</span>
				</div>
				<label class="check"><input type="checkbox" checked={settings.prepareAhead} onchange={(e) => set({ prepareAhead: e.currentTarget.checked })} /> {m.admin_suggest_prepare_idle()}</label>
			</div>
			<ul>
				{#each view.prepare as p (p.song.id)}
					<li>
						<SongArt song={p.song} size={40} radius={8} />
						<span class="text"><strong dir="auto">{p.song.title}</strong><span class="note" dir="auto">{why(p)}</span></span>
						<button class="btn" onclick={() => room?.send({ type: 'prepareSuggested', song: p.song })} aria-label={m.admin_suggest_prepare_now_label({ title: p.song.title })}>{m.admin_suggest_prepare_now()}</button>
					</li>
				{:else}
					<li class="empty note">{m.admin_suggest_prepare_empty()}</li>
				{/each}
			</ul>
		</div>

		<div class="part">
			<h3>{m.admin_suggest_voices()}</h3>
			<ul>
				{#each view.singers as v (v.name)}
					<li>
						<span class="initial" aria-hidden="true">{Array.from(v.name)[0]?.toLocaleUpperCase()}</span>
						<span class="text"><strong dir="auto">{v.name}</strong><span class="note">{voiceLine(v)}</span></span>
						<button class="btn ghost" onclick={() => room?.send({ type: 'forgetVoice', name: v.name })} aria-label={m.admin_suggest_forget_label({ name: v.name })}>{m.admin_suggest_forget()}</button>
					</li>
				{:else}
					<li class="empty note">{m.admin_suggest_no_voices()}</li>
				{/each}
			</ul>
		</div>
	{/if}
</section>

<style>
	.suggest {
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
	.check {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	input[type='checkbox'] {
		width: 1.25rem;
		height: 1.25rem;
		accent-color: var(--accent);
	}
	.source {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
		padding: 0.5rem 0.6rem;
		border-radius: 0.8rem;
		background: var(--surface-2);
	}
	.source > label {
		flex: 1 1 200px;
		display: flex;
		align-items: center;
		gap: 0.6rem;
		min-height: var(--tap);
	}
	.source > label > span,
	.text {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.key {
		flex: 1 1 220px;
		display: flex;
		align-items: flex-end;
		gap: 0.5rem;
	}
	.key label {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 0.2rem;
	}
	.key input {
		min-height: var(--tap);
		border-radius: 0.6rem;
		border: 1px solid var(--border);
		background: var(--surface);
		padding: 0 0.6rem;
	}
	.keyset {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}
	.head > div {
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
		display: flex;
		align-items: center;
		gap: 0.75rem;
		padding: 0.6rem 0.75rem;
		border-radius: 0.8rem;
		background: var(--surface-2);
	}
	li .text {
		flex: 1;
	}
	li.empty {
		display: block;
	}
	.initial {
		flex: none;
		width: 2rem;
		height: 2rem;
		border-radius: 50%;
		background: var(--accent);
		color: var(--bg);
		font-weight: 700;
		display: inline-grid;
		place-items: center;
	}
</style>
