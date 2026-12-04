<script lang="ts">
	// "Find a setting" on the host screen's side menu (approved side-menu mockup, 2026-12-04):
	// type a card or setting name, then pick a result to open its place and show the card.
	import { findSettings, type CardId } from '#lib/core/host/places.ts';
	import { typing } from '#lib/client/keyboard.ts';
	import { placeName, settingWords } from '#lib/ui/host-settings.ts';
	import { Search } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { onpick, autofocus = false }: { onpick: (card: CardId) => void; autofocus?: boolean } = $props();

	let text = $state('');
	let settled = $state('');
	const index = settingWords();
	const titles = new Map(index.map((entry) => [entry.card, entry.words[0]]));
	const matches = $derived(findSettings(index, settled));
	const id = $props.id();

	function pick(card: CardId) {
		text = '';
		settled = '';
		onpick(card);
	}
</script>

<div class="find" role="search">
	<label class="box">
		<Search size={18} aria-hidden="true" />
		<span class="sr">{m.host_find_setting()}</span>
		<!-- svelte-ignore a11y_autofocus -->
		<input
			type="search"
			placeholder={m.host_find_setting()}
			bind:value={text}
			{autofocus}
			aria-controls={id}
			{@attach typing({ onsettle: (value) => (settled = value), onenter: () => matches[0] && pick(matches[0].card) })}
		/>
	</label>
	{#if settled.trim()}
		<ul {id} class="results" aria-label={m.host_find_setting()}>
			{#each matches as match (match.card)}
				<li>
					<button class="result" onclick={() => pick(match.card)}>
						<strong dir="auto">{match.label}</strong>
						<span>{match.inside ? m.host_find_where({ card: titles.get(match.card) ?? '', place: placeName(match.place) }) : placeName(match.place)}</span>
					</button>
				</li>
			{:else}
				<li class="none" role="status">{m.host_find_none()}</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.find {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.box {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: var(--tap);
		padding: 0 12px;
		border-radius: var(--radius);
		background: var(--surface-2);
		border: 1px solid var(--border);
		color: var(--muted);
	}
	.box:focus-within {
		border-color: var(--accent);
	}
	input {
		flex: 1;
		min-width: 0;
		min-height: var(--tap);
		border: 0;
		background: transparent;
		color: var(--text);
		font: inherit;
		outline: none;
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
	.results {
		list-style: none;
		margin: 0;
		padding: 4px;
		border-radius: var(--radius);
		background: var(--surface-2);
		border: 1px solid var(--border-strong);
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.result {
		width: 100%;
		min-height: var(--tap);
		padding: 8px 10px;
		border: 0;
		border-radius: 10px;
		background: transparent;
		color: var(--text);
		font: inherit;
		text-align: start;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.result:hover,
	.result:focus-visible {
		background: var(--accent-soft);
	}
	.result span {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.none {
		padding: 10px;
		color: var(--muted);
		font-size: var(--text-small);
	}
</style>
