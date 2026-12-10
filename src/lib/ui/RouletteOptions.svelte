<script lang="ts">
	// Roulette on the Game card (approved party modes mockup, board "Host: Roulette", 2026-12-04;
	// Games layout mockup, 2026-12-10): Spin now first, since it is the one thing pressed while
	// singing, then what spins, where songs and singers come from, passes, when it spins and
	// mystery songs.
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import type { RoomState } from '#lib/core/room/queue.ts';
	import { songKey } from '#lib/core/songs/songs.ts';
	import { readyToSing } from '#lib/core/prep/prep.ts';
	import { SPIN_PASSES, SPIN_SINGERS, SPIN_WHAT, SPIN_WHEN, type PartySettings, type SpinSingers, type SpinWhat, type SpinWhen } from '#lib/core/party/settings.ts';
	import Choices from '#lib/ui/kit/Choices.svelte';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import SettingGroup from '#lib/ui/kit/SettingGroup.svelte';
	import SettingRow from '#lib/ui/kit/SettingRow.svelte';
	import Checkbox from '#lib/ui/kit/Checkbox.svelte';
	import Dices from '@lucide/svelte/icons/dices';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live }: { room: RoomConnection | null; live: RoomState } = $props();
	const party = $derived(live.party);
	/** Whether a spin picks a song, so the song settings apply. */
	const songSpin = $derived(party.spinWhat === 'both' || party.spinWhat === 'song');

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
	<button class="btn primary spin" onclick={spinNow}><Dices size={20} aria-hidden="true" />{m.roulette_spin_now()}</button>
	<SettingGroup>
		<SettingRow wide title={m.roulette_what()} note={WHAT[party.spinWhat][1]()}>
			<Choices look="chips" label={m.roulette_what()} value={party.spinWhat} items={SPIN_WHAT.map((value) => ({ value, label: WHAT[value][0]() }))} onpick={(spinWhat) => set({ spinWhat })} />
		</SettingRow>
		{#if songSpin}
			<SettingRow wide title={m.roulette_songs_from()} note={m.roulette_ready_note({ count: ready.total })}>
				<div class="sources">
					<Checkbox checked={party.spinFavorites} note={m.roulette_ready_count({ count: ready.favorites })} onchange={(spinFavorites) => set({ spinFavorites })}>
						{m.roulette_from_favorites()}
					</Checkbox>
					<Checkbox checked={party.spinSung} note={m.roulette_ready_count({ count: ready.sung })} onchange={(spinSung) => set({ spinSung })}>
						{m.roulette_from_sung()}
					</Checkbox>
				</div>
			</SettingRow>
			<SwitchRow title={m.roulette_not_ready()} note={m.roulette_not_ready_note()} checked={party.spinNotReady} onclick={() => set({ spinNotReady: !party.spinNotReady })} />
		{/if}
		{#if party.spinWhat !== 'singer' && party.spinWhat !== 'twist'}
			<SettingRow title={m.roulette_singers()}>
				<Choices look="chips" label={m.roulette_singers()} value={party.spinSingers} items={SPIN_SINGERS.map((value) => ({ value, label: SINGERS[value]() }))} onpick={(spinSingers) => set({ spinSingers })} />
			</SettingRow>
		{/if}
		{#if songSpin}
			<SettingRow title={m.roulette_passes()}>
				<Choices look="chips" label={m.roulette_passes()} value={party.passes} items={SPIN_PASSES.map((value) => ({ value, label: String(value) }))} onpick={(passes) => set({ passes })} />
			</SettingRow>
		{/if}
		<SettingRow title={m.roulette_when()}>
			<Choices look="chips" label={m.roulette_when()} value={party.spinWhen} items={SPIN_WHEN.map((value) => ({ value, label: WHEN[value]() }))} onpick={(spinWhen) => set({ spinWhen })} />
		</SettingRow>
		{#if songSpin}
			<SwitchRow title={m.roulette_mystery()} note={m.roulette_mystery_note()} checked={party.mystery} onclick={() => set({ mystery: !party.mystery })} />
		{/if}
	</SettingGroup>
</div>

<style>
	.roulette {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
	.sources {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1.5rem;
	}
	.spin {
		align-self: flex-start;
	}
</style>
