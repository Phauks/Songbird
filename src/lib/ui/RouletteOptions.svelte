<script lang="ts">
	// Roulette's settings on the Party games card (approved party modes mockup, board "Host ·
	// Roulette", 2026-12-04): what spins, where songs and singers come from, passes, when it spins,
	// mystery songs, and Spin now.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { songKey } from '#lib/core/songs/songs.ts';
	import { readyToSing } from '#lib/core/prep/prep.ts';
	import { SPIN_PASSES, SPIN_SINGERS, SPIN_WHAT, SPIN_WHEN, type PartySettings, type SpinSingers, type SpinWhat, type SpinWhen } from '#lib/core/party/settings.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import { Info } from '#lib/ui/icons.ts';
	import Dices from '@lucide/svelte/icons/dices';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const party = $derived(live.party);

	function set(change: Partial<PartySettings>) {
		room?.send({ type: 'party', party: change });
	}

	const WHAT: Record<SpinWhat, [() => string, () => string]> = {
		both: [m.roulette_what_both, m.roulette_what_both_note],
		singer: [m.roulette_what_singer, m.roulette_what_singer_note],
		song: [m.roulette_what_song, m.roulette_what_song_note],
		partner: [m.roulette_what_partner, m.roulette_what_partner_note],
		twist: [m.roulette_what_twist, m.roulette_what_twist_note]
	};
	const SINGERS: Record<SpinSingers, () => string> = {
		everyone: m.roulette_singers_everyone,
		volunteers: m.roulette_singers_volunteers,
		longest: m.roulette_singers_longest
	};
	const WHEN: Record<SpinWhen, () => string> = { tap: m.roulette_when_tap, every: m.roulette_when_every, third: m.roulette_when_third };

	/** Songs ready on this computer from each source, as the library and prep report them. */
	const ready = $derived.by(() => {
		const library = room?.library;
		const isReady = (id: string) => readyToSing(room?.prep[id]) || !!library?.favorites.some((f) => f.song.id === id && f.ready);
		const favorites = new Set((library?.favorites ?? []).filter((f) => f.ready).map((f) => songKey(f.song)));
		const sung = new Set((library?.nights ?? []).flatMap((night) => night.sung).filter((s) => isReady(s.song.id)).map((s) => songKey(s.song)));
		const total = new Set([...(party.spinFavorites ? favorites : []), ...(party.spinSung ? sung : [])]);
		return { favorites: favorites.size, sung: sung.size, total: total.size };
	});

	function spinNow() {
		room?.send({ type: 'spin' });
		// With nothing on stage, the spun song starts straight away.
		if (!live.nowPlaying) room?.send({ type: 'next' });
	}
</script>

<div class="roulette">
	<Choices look="chips" title={m.roulette_what()} value={party.spinWhat} items={SPIN_WHAT.map((value) => ({ value, label: WHAT[value][0]() }))} onpick={(spinWhat) => set({ spinWhat })} />
	<p class="small">{WHAT[party.spinWhat][1]()}</p>

	{#if party.spinWhat === 'both' || party.spinWhat === 'song'}
		<span class="label">{m.roulette_songs_from()}</span>
		<div class="sources">
			<Checkbox checked={party.spinFavorites} note={m.roulette_ready_count({ count: ready.favorites })} onchange={(spinFavorites) => set({ spinFavorites })}>
				{m.roulette_from_favorites()}
			</Checkbox>
			<Checkbox checked={party.spinSung} note={m.roulette_ready_count({ count: ready.sung })} onchange={(spinSung) => set({ spinSung })}>
				{m.roulette_from_sung()}
			</Checkbox>
		</div>
		<p class="info"><Info size={18} aria-hidden="true" />{m.roulette_ready_note({ count: ready.total })}</p>
		<SwitchRow title={m.roulette_not_ready()} note={m.roulette_not_ready_note()} checked={party.spinNotReady} onclick={() => set({ spinNotReady: !party.spinNotReady })} />
	{/if}

	{#if party.spinWhat !== 'singer' && party.spinWhat !== 'twist'}
		<Choices look="chips" title={m.roulette_singers()} value={party.spinSingers} items={SPIN_SINGERS.map((value) => ({ value, label: SINGERS[value]() }))} onpick={(spinSingers) => set({ spinSingers })} />
	{/if}
	{#if party.spinWhat === 'both' || party.spinWhat === 'song'}
		<Choices look="chips" title={m.roulette_passes()} value={party.passes} items={SPIN_PASSES.map((value) => ({ value, label: String(value) }))} onpick={(passes) => set({ passes })} />
	{/if}
	<Choices look="chips" title={m.roulette_when()} value={party.spinWhen} items={SPIN_WHEN.map((value) => ({ value, label: WHEN[value]() }))} onpick={(spinWhen) => set({ spinWhen })} />
	{#if party.spinWhat === 'both' || party.spinWhat === 'song'}
		<SwitchRow title={m.roulette_mystery()} note={m.roulette_mystery_note()} checked={party.mystery} onclick={() => set({ mystery: !party.mystery })} />
	{/if}
	<button class="btn primary spin" onclick={spinNow}><Dices size={20} aria-hidden="true" />{m.roulette_spin_now()}</button>
</div>

<style>
	.roulette {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.small {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.label {
		font-size: var(--text-small);
		font-weight: 700;
		color: var(--muted);
	}
	.sources {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}
	.info {
		display: flex;
		gap: 0.5rem;
		margin: 0;
		padding: 0.6rem 0.75rem;
		border-radius: var(--radius);
		background: var(--info-bg);
		border: 1px solid var(--info-border);
		font-size: var(--text-small);
	}
	.info :global(svg) {
		flex: none;
		color: var(--info);
	}
	.spin {
		align-self: flex-start;
	}
</style>
