<script lang="ts">
	// The twist card on the TV before the count-in (approved party modes mockup, board "Stage ·
	// Twist before the count-in", 2026-12-04): who and what, the twist and what it means, the
	// twists the host allows with this one lit, and whether the singer can still pass.
	import type { QueueEntry } from '#lib/core/room/queue.ts';
	import type { TwistKind } from '#lib/core/party/settings.ts';
	import { hiddenTitle } from '#lib/core/party/roulette.ts';
	import { TWIST_WORDS } from '#lib/client/party-words.ts';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import { m } from '#lib/paraglide/messages.js';

	let { entry, kinds, seconds, passes }: { entry: QueueEntry; kinds: readonly TwistKind[]; seconds: number; passes: number } = $props();

	const kind = $derived(entry.twist!.kind);
	const words = $derived(TWIST_WORDS[kind]);
	const title = $derived(hiddenTitle(entry, false) ? m.roulette_mystery_song() : entry.song.title);
	const shown = $derived(kinds.includes(kind) ? kinds : [...kinds, kind]);
</script>

<div class="twist">
	<p class="eyebrow" dir="auto">{entry.singer} · {title}</p>
	<div class="card hero">
		<Sparkles size={56} aria-hidden="true" />
		<h1>{m.twist_title()}</h1>
		<p class="head">{words.head()}</p>
		<p class="note">{words.note()}</p>
	</div>
	<ul class="kinds" aria-hidden="true">
		{#each shown as one (one)}
			<li class="chip" class:on={one === kind}>{TWIST_WORDS[one].name()}</li>
		{/each}
	</ul>
	<p class="note" dir="auto">
		{m.twist_count_in({ seconds: Math.ceil(seconds) })}{#if passes > 0}{' · '}{m.twist_can_pass({ name: entry.singer })}{/if}
	</p>
</div>

<style>
	.twist {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 22px;
		width: 100%;
		text-align: center;
	}
	.eyebrow {
		margin: 0;
		font-size: 1rem;
	}
	.hero {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 16px;
		width: min(640px, 100%);
		padding: 40px 44px;
		border-radius: 28px;
		border: 2px solid var(--accent);
	}
	.hero > :global(svg) {
		color: var(--pink);
	}
	h1 {
		margin: 0;
		font-size: 3rem;
	}
	.head {
		margin: 0;
		font-size: 2rem;
		font-weight: 700;
	}
	.note {
		margin: 0;
		color: var(--muted);
		font-size: 1.15rem;
	}
	.kinds {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.kinds li {
		font-size: 1rem;
		opacity: 0.55;
	}
	.kinds li.on {
		opacity: 1;
	}
</style>
