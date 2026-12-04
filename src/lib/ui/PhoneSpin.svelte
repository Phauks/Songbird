<script lang="ts">
	// Roulette on a phone (approved party modes mockup, board "Phone · Roulette", 2026-12-04):
	// "You're up" when a spin lands on this person, with Sing it or Use a pass, and the "I'm in"
	// switch when the host spins volunteers. The room checks every pass (party/roulette.ts).
	import type { QueueEntry, RoomState } from '#lib/core/room/queue.ts';
	import { sameSinger } from '#lib/core/room/queue.ts';
	import { hiddenTitle, passesLeft } from '#lib/core/party/roulette.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import SwitchRow from '#lib/ui/kit/SwitchRow.svelte';
	import { RefreshCw } from '#lib/ui/icons.ts';
	import Dices from '@lucide/svelte/icons/dices';
	import MicVocal from '@lucide/svelte/icons/mic-vocal';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live, name, spun }: { room: RoomConnection; live: RoomState; name: string; spun: QueueEntry | null } = $props();

	/** "Sing it" only closes the card on this phone; the song is already on its way. */
	let dismissed = $state<string | null>(null);
	const roulette = $derived(spun?.roulette ?? null);
	const shown = $derived(!!spun && !!roulette && dismissed !== `${spun.id}:${roulette.at}`);
	const left = $derived(passesLeft(live, name));
	const songSpin = $derived(roulette?.what === 'both' || roulette?.what === 'song');
	const mainSinger = $derived(!!spun && sameSinger(spun.singer, name));
	const volunteering = $derived(live.roulette.volunteers.some((n) => sameSinger(n, name)));
	const from = $derived(roulette?.from === 'favorites' ? m.roulette_from_favorites_line() : roulette?.from === 'sung' ? m.roulette_from_sung_line() : '');
</script>

{#if shown && spun && roulette}
	<section class="card spin" aria-labelledby="spin-title">
		<span class="eyebrow"><Dices size={20} aria-hidden="true" />{m.roulette_eyebrow()}</span>
		<h2 id="spin-title">{m.roulette_youre_up()}</h2>
		<p class="song">
			{#if hiddenTitle(spun, false)}
				<b>{m.roulette_mystery_song()}</b>
			{:else}
				<b dir="auto">{spun.song.title}</b><span dir="auto">{spun.song.artist}{from ? ` · ${from}` : ''}</span>
			{/if}
		</p>
		<button class="btn primary" onclick={() => (dismissed = `${spun.id}:${roulette.at}`)}><MicVocal size={20} aria-hidden="true" />{m.roulette_sing_it()}</button>
		{#if songSpin && mainSinger}
			<button class="btn ghost" disabled={left < 1} onclick={() => room.send({ type: 'pass' })}><RefreshCw size={18} aria-hidden="true" />{m.roulette_use_pass()}</button>
			<p class="small">{m.roulette_passes_left({ count: left })}</p>
		{/if}
	</section>
{/if}

{#if live.party.spinSingers === 'volunteers'}
	<section class="card volunteer">
		<SwitchRow title={m.roulette_im_in()} note={m.roulette_im_in_note()} checked={volunteering} onclick={() => room.send({ type: 'volunteer', on: !volunteering })} />
	</section>
{/if}

<style>
	.spin {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.6rem;
		text-align: center;
		border-color: var(--accent);
	}
	.eyebrow {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
	h2 {
		margin: 0;
		font-size: 1.6rem;
	}
	.song {
		display: flex;
		flex-direction: column;
		margin: 0;
	}
	.song span,
	.small {
		color: var(--muted);
		font-size: var(--text-small);
	}
	.small {
		margin: 0;
	}
	.spin .btn {
		width: 100%;
	}
</style>
