<script lang="ts">
	// Battle challenges on a phone (approved party modes mockup, board "Phone · Challenge",
	// 2026-12-04): a challenge someone sent this phone, with Accept or Not this time; one this
	// phone sent, waiting for an answer; and the people this phone can challenge to sing its next
	// song with it. The room checks every step (src/lib/core/party/battle.ts).
	import type { QueueEntry, RoomState } from '#lib/core/room/queue.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import { challengeable, defaultRules, openChallenges } from '#lib/core/party/battle.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { FORMAT_WORDS, JUDGE_WORDS } from '#lib/client/party-words.ts';
	import Swords from '@lucide/svelte/icons/swords';
	import { Check, ChevronDown } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live, name, next }: { room: RoomConnection; live: RoomState; name: string; next: QueueEntry | null } = $props();

	let now = $state(Date.now());
	$effect(() => {
		now = room.serverNow();
		const timer = setInterval(() => (now = room.serverNow()), 5000);
		return () => clearInterval(timer);
	});
	let picking = $state(false);

	const open = $derived(openChallenges(live.challenges, now).filter((c) => live.queue.some((entry) => entry.id === c.entryId)));
	const forMe = $derived(open.find((c) => sameSinger(c.to, name)) ?? null);
	const fromMe = $derived(next ? (open.find((c) => c.entryId === next.id) ?? null) : null);
	const songOf = (entryId: string) => live.queue.find((entry) => entry.id === entryId)?.song ?? null;
	const rules = $derived(defaultRules(live.party));
	const people = $derived(
		challengeable([...(live.nowPlaying ? [live.nowPlaying] : []), ...live.queue, ...live.history], name)
	);
	/** Only a song of my own with nobody else on it can become a battle. */
	const canChallenge = $derived(live.party.challenges && !!next && !next.battle && !next.partners?.length && !fromMe);

	function answer(challengeId: string, accept: boolean) {
		room.send({ type: 'answerChallenge', challengeId, accept });
	}
	function challenge(to: string) {
		if (!next) return;
		room.send({ type: 'challenge', entryId: next.id, to });
		picking = false;
	}
</script>

{#if forMe}
	{@const song = songOf(forMe.entryId)}
	<section class="card invite" aria-labelledby="invite-title">
		<Swords size={28} aria-hidden="true" />
		<span class="eyebrow">{m.battle_eyebrow()}</span>
		<h2 id="invite-title" dir="auto">{m.battle_challenges_you({ name: forMe.from })}</h2>
		{#if song}<p class="song" dir="auto"><b>{song.title}</b> · {song.artist}</p>{/if}
		<p class="note">{m.battle_challenge_rules({ format: FORMAT_WORDS[rules.format].name(), judged: JUDGE_WORDS[rules.judge].judged() })} {FORMAT_WORDS[rules.format].note()}</p>
		<div class="actions">
			<button class="btn primary" onclick={() => answer(forMe.id, true)}><Check size={18} aria-hidden="true" />{m.battle_accept()}</button>
			<button class="btn ghost" onclick={() => answer(forMe.id, false)}>{m.battle_decline()}</button>
		</div>
	</section>
{/if}

{#if fromMe}
	<section class="card waiting" aria-live="polite">
		<Swords size={20} aria-hidden="true" />
		<span dir="auto">{m.battle_challenge_waiting({ name: fromMe.to })}</span>
		<button class="btn ghost" onclick={() => answer(fromMe.id, false)}>{m.battle_challenge_cancel()}</button>
	</section>
{:else if canChallenge && next}
	<section class="card pick" aria-labelledby="pick-title">
		<button class="btn ghost toggle" aria-expanded={picking} onclick={() => (picking = !picking)}>
			<Swords size={18} aria-hidden="true" /><span id="pick-title">{m.battle_challenge_someone()}</span><ChevronDown size={18} aria-hidden="true" />
		</button>
		{#if picking}
			<p class="note" dir="auto">{m.battle_challenge_song({ title: next.song.title })} {m.battle_challenge_turn()}</p>
			{#if people.length}
				<ul>
					{#each people as person (person)}
						<li>
							<span class="avatar" aria-hidden="true">{person.slice(0, 1).toUpperCase()}</span>
							<span class="who" dir="auto">{person}</span>
							<button class="btn ghost" aria-label={m.battle_challenge_name({ name: person })} onclick={() => challenge(person)}
								><Swords size={16} aria-hidden="true" />{m.battle_challenge()}</button
							>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="note">{m.battle_no_one()}</p>
			{/if}
		{/if}
	</section>
{/if}

<style>
	.invite {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
		text-align: center;
		border-color: var(--accent);
	}
	.invite > :global(svg) {
		color: var(--pink);
	}
	h2 {
		margin: 0;
		font-size: 1.3rem;
	}
	.song,
	.note {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-note);
	}
	.song b {
		color: var(--text);
	}
	.actions {
		display: flex;
		gap: 0.5rem;
		flex-wrap: wrap;
		justify-content: center;
	}
	.waiting {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}
	.waiting span {
		flex: 1;
	}
	.waiting > :global(svg) {
		color: var(--pink);
	}
	.pick {
		display: flex;
		flex-direction: column;
		gap: 0.6rem;
	}
	.toggle {
		justify-content: flex-start;
	}
	.toggle span {
		flex: 1;
		text-align: start;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}
	li {
		display: flex;
		align-items: center;
		gap: 0.6rem;
	}
	.avatar {
		display: grid;
		place-items: center;
		width: 2rem;
		height: 2rem;
		border-radius: 50%;
		background: var(--surface-3);
		font-weight: 700;
	}
	.who {
		flex: 1;
	}
</style>
