<script lang="ts">
	// Roulette on the TV before a spun song (approved party modes mockup, board "Stage · Roulette
	// wheel", 2026-12-04): a reel of names (or titles) spins and lands under the pointer, then the
	// reveal. With the room's motion set to Reduce it fades straight to the result.
	import type { QueueEntry } from '#lib/core/room/queue.ts';
	import { READY_SECONDS } from '#lib/core/room/queue.ts';
	import { hiddenTitle } from '#lib/core/party/roulette.ts';
	import { ChevronDown, Check } from '#lib/ui/icons.ts';
	import Dices from '@lucide/svelte/icons/dices';
	import { TWIST_WORDS } from '#lib/client/party-words.ts';
	import type { TwistKind } from '#lib/core/party/settings.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { entry, seconds, passes, reduced }: { entry: QueueEntry; seconds: number; passes: number; reduced: boolean } = $props();

	const spun = $derived(entry.roulette!);
	/** The reel spins for the first few seconds of the countdown, then shows who or what it landed on. */
	const SPIN_SECONDS = 3.5;
	const landed = $derived(reduced || seconds <= READY_SECONDS - SPIN_SECONDS);
	const ROW = 64;
	const LAPS = 4;
	const slots = $derived(Array.from({ length: LAPS }, () => spun.wheel).flat());
	const target = $derived((LAPS - 1) * spun.wheel.length + Math.max(0, spun.wheel.indexOf(spun.landed)));
	const mystery = $derived(hiddenTitle(entry, false));
	let moved = $state(false);
	$effect(() => {
		// One frame at the top, then the long ease down to the winner.
		const frame = requestAnimationFrame(() => (moved = true));
		return () => cancelAnimationFrame(frame);
	});
	const offset = $derived(moved || reduced ? target * ROW : 0);
	/** A twist spin's wheel holds twist kinds; the screen shows their names. */
	const label = (slot: string) => (spun.what === 'twist' ? (TWIST_WORDS[slot as TwistKind]?.name() ?? slot) : slot);
	const headline = $derived(
		spun.what === 'twist'
			? m.roulette_twist_landed({ twist: label(spun.landed) })
			: spun.what === 'partner'
			? m.roulette_joins({ name: spun.landed })
			: spun.what === 'song'
				? mystery
					? m.roulette_mystery_song()
					: m.roulette_song_landed({ title: spun.landed })
				: m.roulette_sings({ name: spun.landed })
	);
	const from = $derived(spun.from === 'favorites' ? m.roulette_from_favorites_line() : spun.from === 'sung' ? m.roulette_from_sung_line() : '');
	const canPass = $derived((spun.what === 'both' || spun.what === 'song' || spun.what === 'twist') && passes > 0);
</script>

<div class="wheel">
	<div class="reel" aria-hidden="true">
		<ChevronDown size={48} />
		<div class="window">
			<ol style:transform="translateY({-offset}px)" style:transition={reduced ? 'none' : `transform ${SPIN_SECONDS}s cubic-bezier(0.12, 0.7, 0.2, 1)`}>
				{#each slots as slot, i (i)}
					<li class:hit={landed && i === target}>{spun.what === 'song' && mystery ? '?' : label(slot)}</li>
				{/each}
			</ol>
		</div>
	</div>
	<div class="reveal" class:shown={landed} aria-live="polite">
		<p class="eyebrow">{m.roulette_eyebrow()}</p>
		{#if landed}
			<h1 dir="auto"><Dices size={40} aria-hidden="true" />{headline}</h1>
			<div class="song">
				{#if mystery}
					<strong>{m.roulette_mystery_song()}</strong>
				{:else}
					<strong dir="auto">{entry.song.title}</strong>
					<span dir="auto">{entry.song.artist}{from ? ` · ${from}` : ''}</span>
				{/if}
			</div>
			<p class="when">
				<Check size={18} aria-hidden="true" />
				{canPass ? m.roulette_starts_unless({ seconds: Math.ceil(seconds), name: entry.singer }) : m.party_starts_in({ seconds: Math.ceil(seconds) })}
			</p>
			{#if canPass}<p class="small" dir="auto">{spun.what === 'twist' ? m.twist_can_pass({ name: entry.singer }) : m.roulette_can_pass({ name: entry.singer })}</p>{/if}
		{/if}
	</div>
</div>

<style>
	.wheel {
		display: flex;
		align-items: center;
		gap: 56px;
		width: 100%;
		padding: 16px;
	}
	.reel {
		display: flex;
		flex-direction: column;
		align-items: center;
		color: var(--gold);
	}
	.window {
		position: relative;
		width: 320px;
		height: 192px;
		overflow: hidden;
		border-radius: 24px;
		background: var(--surface);
		border: 1px solid var(--border-strong);
		mask-image: linear-gradient(transparent, black 30%, black 70%, transparent);
	}
	ol {
		list-style: none;
		margin: 0;
		padding: 64px 0 0;
	}
	li {
		height: 64px;
		display: grid;
		place-items: center;
		font-size: 30px;
		font-weight: 700;
		color: var(--muted);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		padding: 0 16px;
	}
	li.hit {
		color: var(--text);
		font-size: 36px;
	}
	.reveal {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 14px;
		opacity: 0.4;
		transition: opacity 0.4s ease;
	}
	.reveal.shown {
		opacity: 1;
	}
	.eyebrow {
		margin: 0;
	}
	h1 {
		display: flex;
		align-items: center;
		gap: 16px;
		margin: 0;
		font-size: 3.4rem;
	}
	h1 :global(svg) {
		color: var(--gold);
	}
	.song {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 1.6rem;
	}
	.song span {
		font-size: 1.2rem;
		color: var(--muted);
	}
	.when {
		display: flex;
		align-items: center;
		gap: 8px;
		margin: 0;
		font-size: 1.3rem;
		color: var(--good-text);
	}
	.small {
		margin: 0;
		color: var(--muted);
	}
</style>
