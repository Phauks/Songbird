<script lang="ts">
	// The leaderboard on the TV between songs (approved party modes mockup, board "Stage ·
	// Leaderboard between songs", 2026-12-04): places, awards so far, and who is up next.
	import { ParaglideMessage } from '@inlang/paraglide-js-svelte';
	import Crown from '@lucide/svelte/icons/crown';
	import Trophy from '@lucide/svelte/icons/trophy';
	import Medal from '@lucide/svelte/icons/medal';
	import Award from '@lucide/svelte/icons/award';
	import Timer from '@lucide/svelte/icons/timer';
	import Heart from '@lucide/svelte/icons/heart';
	import AudioWaveform from '@lucide/svelte/icons/audio-waveform';
	import Star from '@lucide/svelte/icons/star';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import { crownNews, crownOf } from '#lib/core/party/king.ts';
	import type { PartySettings } from '#lib/core/party/settings.ts';
	import { awards, standings, type AwardKind } from '#lib/core/party/standings.ts';
	import { votingOpen, type SongTally } from '#lib/core/party/tally.ts';
	import { awardWords, crowdWords, crownSong, crownWords, standingsEyebrow, standingValue } from '#lib/client/party-words.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { party, tally, now, nextUp }: { party: PartySettings; tally: SongTally[]; now: number; nextUp: string | null } = $props();

	/** At most this many rows fit on the TV, even when the host shows everyone. */
	const MOST = 8;
	const rows = $derived(standings(tally, party).slice(0, party.show || MOST));
	const titles = $derived(party.awards ? awards(tally) : []);
	const last = $derived(tally[0] ?? null);
	const crowd = $derived(last && party.vote && (party.voteLive || !votingOpen(last, now)) ? crowdWords(last) : null);
	const voting = $derived(!!last && party.vote && !party.voteLive && votingOpen(last, now));
	const AWARD_ICONS: Record<AwardKind, typeof Award> = { steadiest: Award, 'on-beat': Timer, vibrato: AudioWaveform, crowd: Heart, bravest: Sparkles };
	/** King of the stage: who holds the crown, and what the last song did to it. */
	const crown = $derived(party.game === 'king' ? crownOf(tally, party) : null);
	const news = $derived(party.game === 'king' ? crownNews(tally, party) : null);
</script>

<div class="standings">
	<div class="board">
		<p class="eyebrow">{standingsEyebrow(party)}</p>
		<h1>{m.party_leaderboard()}</h1>
		<ol>
			{#each rows as row (row.name)}
				<li class:first={row.place === 1} class:podium={row.place <= 3}>
					<span class="place">
						{#if row.place === 1}<Crown size={36} aria-hidden="true" />{:else if row.place === 2}<Trophy size={30} aria-hidden="true" />{:else if row.place === 3}<Medal size={30} aria-hidden="true" />{:else}{row.place}{/if}
					</span>
					<b class="name" dir="auto">{row.name}</b>
					{#if row.song}<span class="song" dir="auto">{row.song.title}</span>{/if}
					{#if !party.kind || row.place <= 3}<b class="value">{standingValue(row.value, party)}</b>{/if}
				</li>
			{/each}
		</ol>
	</div>
	<aside>
		{#if party.game === 'king'}
			<div class="card king">
				<p class="eyebrow">{m.king_title()}</p>
				<p class="award"><Crown size={28} aria-hidden="true" /><b dir="auto">{crownWords(crown, news)}</b></p>
				{#if crown}<p class="small" dir="auto">{crownSong(crown)}</p>{/if}
			</div>
		{/if}
		{#if titles.length}
			<div class="card">
				<p class="eyebrow">{m.party_awards_so_far()}</p>
				{#each titles as title (title.kind + title.name)}
					{@const Icon = AWARD_ICONS[title.kind]}
					<p class="award"><Icon size={24} aria-hidden="true" /><span dir="auto"><ParaglideMessage message={m.party_award_line} inputs={{ award: awardWords(title.kind), name: title.name }}>{#snippet strong({ children })}<b>{@render children?.()}</b>{/snippet}</ParaglideMessage></span></p>
				{/each}
			</div>
		{/if}
		{#if crowd || voting}
			<div class="card">
				<p class="award"><Star size={24} aria-hidden="true" /><span dir="auto">{crowd ?? m.party_voting_now()}</span></p>
				{#if last}<p class="small" dir="auto">{last.title}</p>{/if}
			</div>
		{/if}
		{#if nextUp}
			<div class="card next">
				<p class="eyebrow">{m.party_up_next()}</p>
				<p class="up" dir="auto">{nextUp}</p>
			</div>
		{/if}
	</aside>
</div>

<style>
	.king {
		border: 1px solid var(--gold);
	}
	.king :global(svg) {
		color: var(--gold);
	}
	.standings {
		display: flex;
		gap: 48px;
		width: 100%;
		padding: 8px 16px;
	}
	.board {
		flex: 1.3;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	h1 {
		margin: 0;
		font-size: 3rem;
	}
	.eyebrow {
		margin: 0;
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	li {
		display: flex;
		align-items: center;
		gap: 20px;
		padding: 10px 22px;
		border-radius: 16px;
		background: var(--surface);
		font-size: 1.4rem;
	}
	li.podium {
		font-size: 1.7rem;
	}
	li.first {
		font-size: 2rem;
		padding: 14px 22px;
		border-radius: 18px;
		background: color-mix(in srgb, var(--gold) 12%, transparent);
		border: 1px solid var(--gold);
	}
	.place {
		display: flex;
		justify-content: center;
		width: 36px;
		color: var(--faint);
		font-weight: 700;
	}
	li.first .place,
	li.first .value {
		color: var(--gold);
	}
	.name {
		flex: 1;
	}
	.song {
		font-size: 1rem;
		color: var(--faint);
	}
	.value {
		font-variant-numeric: tabular-nums;
	}
	aside {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 18px;
		padding-top: 84px;
	}
	.card {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.next {
		background: var(--hero);
	}
	.award {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin: 0;
		font-size: 1.2rem;
	}
	.award :global(svg) {
		flex: none;
		color: var(--title-icon);
	}
	.small {
		margin: 0;
		color: var(--faint);
	}
	.up {
		margin: 0;
		font-size: 1.6rem;
		font-weight: 700;
	}
</style>
