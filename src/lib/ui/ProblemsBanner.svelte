<script lang="ts">
	// The "needs you" banner at the top of the admin screen (approved mockup, 2026-12-03). Only
	// problems that need the host count; warnings and things Songbird fixed stay in the card.
	import { needsHost, type Problem } from '#lib/core/errors/problems.ts';
	import { wordsFor } from '#lib/client/problem-words.ts';
	import { hostPlace } from '#lib/client/host-place.svelte.ts';
	import { CircleAlert } from '#lib/ui/icons.ts';
	import { m } from '#lib/paraglide/messages.js';

	let { problems, songTitle }: { problems: Problem[]; songTitle: (songId: string) => string | null } = $props();

	const urgent = $derived(needsHost(problems));
	const songs = $derived(urgent.filter((problem) => problem.songId));
	const headline = $derived(
		songs.length === urgent.length
			? m.problems_songs_need_you({ count: songs.length })
			: m.problems_things_need_you({ count: urgent.length })
	);
	const first = $derived(urgent[0]);
	const detail = $derived.by(() => {
		if (!first) return '';
		const title = first.songId ? songTitle(first.songId) : null;
		const words = wordsFor({ ...first, subject: first.subject ?? title ?? undefined }, 'admin');
		return words?.title ?? '';
	});

	function show() {
		hostPlace.reveal('problems');
	}
</script>

{#if urgent.length}
	<div class="banner" role="alert">
		<CircleAlert size={22} color="var(--danger)" aria-hidden="true" />
		<strong>{headline}</strong>
		<span>{urgent.length > 1 ? m.problems_and_more({ detail, count: urgent.length - 1 }) : detail}</span>
		<button class="btn primary" onclick={show}>{m.problems_show()}</button>
	</div>
{/if}

<style>
	.banner {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.75rem;
		padding: 0.75rem 1rem;
		border-radius: var(--radius);
		background: var(--bad-bg);
		border: 1px solid var(--bad-border);
	}
	span {
		flex: 1 1 16rem;
		color: var(--bad-text-soft);
	}
</style>
