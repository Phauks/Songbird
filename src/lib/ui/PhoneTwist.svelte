<script lang="ts">
	// Twists on a phone (party modes design: "the singer sees the twist and can use a pass"; laid
	// out like the approved "Phone · Roulette" card, 2026-12-04): the twist on this person's song
	// with Use a pass, or with twists at the singer's choice, a Draw a twist button for their next
	// song. The room checks every ask and pass (party/twists.ts).
	import type { RoomState } from '#lib/core/room/queue.ts';
	import type { RoomConnection } from '#lib/client/room.svelte.ts';
	import { passesLeft } from '#lib/core/party/passes.ts';
	import { droppable, myNextSong } from '#lib/core/party/twists.ts';
	import { TWIST_WORDS } from '#lib/client/party-words.ts';
	import { RefreshCw } from '#lib/ui/icons.ts';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import { m } from '#lib/paraglide/messages.js';

	let { room, live, name, now }: { room: RoomConnection; live: RoomState; name: string; now: number } = $props();

	const twisted = $derived(droppable(live, name, now));
	const left = $derived(passesLeft(live, name));
	const next = $derived(live.party.twistOften === 'choice' ? myNextSong(live, name) : null);
</script>

{#if twisted?.twist}
	{@const words = TWIST_WORDS[twisted.twist.kind]}
	<section class="card twist" aria-labelledby="twist-title">
		<span class="eyebrow"><Sparkles size={20} aria-hidden="true" />{m.twist_title()}</span>
		<h2 id="twist-title">{m.twist_phone_title()}</h2>
		<p class="head">{words.head()}</p>
		<p class="small">{words.note()}</p>
		<button class="btn ghost" disabled={left < 1} onclick={() => room.send({ type: 'dropTwist' })}><RefreshCw size={18} aria-hidden="true" />{m.twist_drop()}</button>
		<p class="small">{m.roulette_passes_left({ count: left })}</p>
	</section>
{:else if next}
	<section class="card twist" aria-labelledby="dare-title">
		<span class="eyebrow"><Sparkles size={20} aria-hidden="true" />{m.twist_title()}</span>
		<h2 id="dare-title">{m.twist_ask_title()}</h2>
		<p class="small" dir="auto">{m.twist_ask_note()} · {next.song.title}</p>
		<button class="btn primary" onclick={() => room.send({ type: 'askTwist' })}><Sparkles size={18} aria-hidden="true" />{m.twist_ask()}</button>
	</section>
{/if}

<style>
	.twist {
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
		font-size: 1.5rem;
	}
	.head {
		margin: 0;
		font-size: 1.2rem;
		font-weight: 700;
	}
	.small {
		margin: 0;
		color: var(--muted);
		font-size: var(--text-small);
	}
	.twist .btn {
		width: 100%;
	}
</style>
